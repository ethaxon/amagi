import { ArkErrors, type } from "arktype";
import type { AppCoreNativeResourceGrant } from "../api-client/contract";
import { apiAssetPath } from "../api-client/routes";
import type { CryptoService } from "../crypto";
import { normalizeApiBaseUrl } from "../server-connection/settings";

const GRANT_AUDIENCE = "urn:amagi:native-resources";
const GRANT_SCOPE = "native-resource:read";
const CHILD_TTL_SECONDS = 300;
const MAX_PRIMARY_TTL_MS = 3_600_000;
const PROACTIVE_RENEW_LEAD_MS = 300_000;
const MIN_FALLBACK_REMAINING_MS = 30_000;
const MIN_CACHED_URL_REMAINING_MS = 60_000;
const MAX_CACHED_ASSET_URLS = 2048;
const MAX_TRANSIENT_RETRIES = 3;
const CANONICAL_UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const GrantReplySchema = type({
	"+": "reject",
	grant: "string",
	issuedAt: "string",
	expiresAt: "string",
	childTtlSeconds: "300",
});

const ParentMacaroonSchema = type({
	"+": "reject",
	v: "2",
	"i?": "string | null",
	"i64?": "string | null",
	"l?": "null",
	"l64?": "null",
	"s?": "null",
	c: "unknown[]",
	s64: "string",
});

const PrimaryIdentifierSchema = type({
	"+": "reject",
	v: "1",
	kid: "string > 0",
	audience: `"${GRANT_AUDIENCE}"`,
	userId: "string > 0",
	scope: `"${GRANT_SCOPE}"`,
	issuedAt: "number.integer",
	expiresAt: "number.integer",
	childTtlSeconds: "300",
});

export interface NativeResourceUrl {
	readonly url: string;
	readonly expiresAt: number;
}

export interface ResourceGrantServiceOptions {
	readonly apiBaseUrl: string;
	readonly issue: (signal: AbortSignal) => Promise<AppCoreNativeResourceGrant>;
	readonly crypto: Pick<CryptoService, "hmacSha256">;
	readonly now?: () => number;
	readonly isVisible: () => boolean;
	readonly onVisibilityChange: (listener: () => void) => () => void;
}

interface ParsedPrimaryGrant {
	readonly token: {
		readonly i?: string | null;
		readonly i64?: string | null;
		readonly s64: string;
	};
	readonly identity: typeof PrimaryIdentifierSchema.infer;
	readonly expiresAt: number;
}

export function encodeBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary)
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");
}

export function decodeBase64Url(value: string): Uint8Array {
	if (!/^[A-Za-z0-9_-]+$/.test(value)) {
		throw new Error("Invalid base64url encoding");
	}
	const bytes = Uint8Array.from(
		atob(value.replaceAll("-", "+").replaceAll("_", "/")),
		(character) => character.charCodeAt(0),
	);
	if (encodeBase64Url(bytes) !== value) {
		throw new Error("Noncanonical base64url encoding");
	}
	return bytes;
}

function isTransientGrantError(error: unknown): boolean {
	if (error instanceof DOMException && error.name === "AbortError") {
		return false;
	}
	if (typeof error === "object" && error !== null && "status" in error) {
		const status = (error as { status?: unknown }).status;
		if (typeof status === "number") {
			return status >= 500 && status <= 599;
		}
	}
	return error instanceof TypeError;
}

function parseIsoTimestampMs(value: string): number {
	try {
		return Temporal.Instant.from(value).epochMilliseconds;
	} catch {
		throw new Error("Invalid resource grant timestamp");
	}
}

export interface ResourceGrantLease extends Disposable {
	readonly result: Promise<NativeResourceUrl>;
}

/**
 * Owns a single in-memory primary Macaroon V2JSON grant for one signed-in
 * connection and locally attenuates short-lived, per-asset `resource_token`
 * URLs for native browser multimedia loading (`<img>` without JS blob fetch).
 */
export interface ResourceGrantClient extends Disposable {
	acquireAssetUrl(
		assetId: string,
		options: { renew: boolean },
	): ResourceGrantLease;
}

export class ResourceGrantServiceForWeb implements ResourceGrantClient {
	private readonly encoder = new TextEncoder();
	private readonly decoder = new TextDecoder("utf-8", { fatal: true });
	private readonly apiBaseUrl: string;
	private readonly issueGrant: (
		signal: AbortSignal,
	) => Promise<AppCoreNativeResourceGrant>;
	private readonly crypto: Pick<CryptoService, "hmacSha256">;
	private readonly clockNow: () => number;
	private readonly isVisible: () => boolean;
	private readonly resources: DisposableStack;

	private readonly owner = new AbortController();
	private activity = new AbortController();
	private visibilityScope = new AbortController();
	private parent: ParsedPrimaryGrant | undefined;
	private pending: Promise<ParsedPrimaryGrant> | undefined;
	private readonly derivedUrls = new Map<string, NativeResourceUrl>();
	private readonly pendingDerivations = new Map<
		string,
		Promise<NativeResourceUrl>
	>();
	private clockOffsetMs = 0;
	private activeLeases = 0;
	private renewalTimer: ReturnType<typeof setTimeout> | undefined;
	private renewalFailures = 0;

	constructor(options: ResourceGrantServiceOptions) {
		using rollback = new DisposableStack();
		this.apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl);
		this.issueGrant = options.issue;
		this.crypto = options.crypto;
		this.clockNow =
			options.now ?? (() => Temporal.Now.instant().epochMilliseconds);
		this.isVisible = options.isVisible;
		if (!this.isVisible()) {
			this.visibilityScope.abort(new DOMException("Page hidden", "AbortError"));
		}
		rollback.defer(() => {
			this.parent = undefined;
			this.pending = undefined;
			this.derivedUrls.clear();
			this.pendingDerivations.clear();
		});
		rollback.defer(() => this.clearRenewalTimer());
		rollback.defer(
			options.onVisibilityChange(() => {
				if (!this.isVisible()) {
					this.visibilityScope.abort(
						new DOMException("Page hidden", "AbortError"),
					);
					this.pending = undefined;
					this.clearRenewalTimer();
				} else {
					this.visibilityScope = new AbortController();
					this.renewalFailures = 0;
					this.scheduleRenewal();
				}
			}),
		);
		rollback.defer(() => {
			this.owner.abort(
				new DOMException("ResourceGrantService disposed", "AbortError"),
			);
		});
		this.resources = rollback.move();
	}

	/**
	 * Marks an active viewer so proactive background renewal keeps the primary
	 * grant warm while the page is visible. Dispose the returned lease on unmount.
	 */
	acquireAssetUrl(
		assetId: string,
		options: { renew: boolean },
	): ResourceGrantLease {
		using rollback = new DisposableStack();
		const controller = new AbortController();
		rollback.use(this.activate());
		rollback.defer(() => controller.abort());
		const result = this.deriveAssetUrl(assetId, {
			...options,
			signal: controller.signal,
		});
		const lease = rollback.move();
		return {
			result,
			[Symbol.dispose]() {
				lease.dispose();
			},
		};
	}

	activate(): Disposable {
		this.owner.signal.throwIfAborted();
		if (this.activeLeases === 0) {
			this.activity = new AbortController();
		}
		this.activeLeases += 1;
		this.renewalFailures = 0;
		this.scheduleRenewal();

		const release = new DisposableStack();
		release.defer(() => {
			this.activeLeases = Math.max(0, this.activeLeases - 1);
			if (this.activeLeases === 0) {
				this.activity.abort(
					new DOMException("No active viewers", "AbortError"),
				);
				this.pending = undefined;
			}
			this.scheduleRenewal();
		});
		return {
			[Symbol.dispose]() {
				release.dispose();
			},
		};
	}

	/**
	 * Locally attenuates the primary Macaroon into a short-lived asset URL carrying
	 * `?resource_token=<base64url(v2json)>`. Never embeds OIDC Bearer tokens.
	 */
	async deriveAssetUrl(
		assetId: string,
		options?: { renew?: boolean; signal?: AbortSignal },
	): Promise<NativeResourceUrl> {
		if (!CANONICAL_UUID_PATTERN.test(assetId)) {
			throw new Error("Invalid canonical asset identifier");
		}
		const currentSignal = this.combinedSignal(options?.signal);
		currentSignal.throwIfAborted();

		const forceRenew = options?.renew === true;
		if (
			!forceRenew &&
			this.parent &&
			this.parent.expiresAt - this.serverNow() > PROACTIVE_RENEW_LEAD_MS
		) {
			const cached = this.getCachedUrl(this.parent, assetId);
			if (cached) {
				return cached;
			}
		}

		let grant: ParsedPrimaryGrant;
		try {
			grant = await this.obtainPrimaryGrant(
				forceRenew ||
					(this.parent !== undefined &&
						this.parent.expiresAt - this.serverNow() <=
							PROACTIVE_RENEW_LEAD_MS),
				currentSignal,
			);
		} catch (error) {
			currentSignal.throwIfAborted();
			if (
				!isTransientGrantError(error) ||
				!this.parent ||
				this.parent.expiresAt - this.serverNow() < MIN_FALLBACK_REMAINING_MS
			) {
				throw error;
			}
			grant = this.parent;
		}
		currentSignal.throwIfAborted();

		if (!forceRenew) {
			const cached = this.getCachedUrl(grant, assetId);
			if (cached) {
				return cached;
			}
		}

		const cacheKey = this.assetCacheKey(grant, assetId);
		const inFlight = !forceRenew
			? this.pendingDerivations.get(cacheKey)
			: undefined;
		if (inFlight) {
			return raceWithSignal(inFlight, currentSignal);
		}

		const derivation = this.attenuateAssetUrl(grant, assetId, cacheKey).finally(
			() => {
				if (this.pendingDerivations.get(cacheKey) === derivation) {
					this.pendingDerivations.delete(cacheKey);
				}
			},
		);
		void derivation.catch(() => undefined);
		this.pendingDerivations.set(cacheKey, derivation);
		return raceWithSignal(derivation, currentSignal);
	}

	[Symbol.dispose](): void {
		this.resources.dispose();
	}

	private assetCacheKey(grant: ParsedPrimaryGrant, assetId: string): string {
		return `${grant.token.s64}:${assetId}`;
	}

	private getCachedUrl(
		grant: ParsedPrimaryGrant,
		assetId: string,
	): NativeResourceUrl | undefined {
		const key = this.assetCacheKey(grant, assetId);
		const cached = this.derivedUrls.get(key);
		if (!cached) {
			return undefined;
		}
		if (cached.expiresAt - this.clockNow() <= MIN_CACHED_URL_REMAINING_MS) {
			this.derivedUrls.delete(key);
			return undefined;
		}
		// Refresh insertion order for bounded LRU eviction.
		this.derivedUrls.delete(key);
		this.derivedUrls.set(key, cached);
		return cached;
	}

	private setCachedUrl(key: string, resource: NativeResourceUrl): void {
		if (this.derivedUrls.has(key)) {
			this.derivedUrls.delete(key);
		} else if (this.derivedUrls.size >= MAX_CACHED_ASSET_URLS) {
			const oldest = this.derivedUrls.keys().next().value;
			if (oldest !== undefined) {
				this.derivedUrls.delete(oldest);
			}
		}
		this.derivedUrls.set(key, resource);
	}

	private async attenuateAssetUrl(
		grant: ParsedPrimaryGrant,
		assetId: string,
		cacheKey: string,
	): Promise<NativeResourceUrl> {
		const issuedAt = Math.floor(this.serverNow() / 1000);
		const expiresAt = Math.min(
			issuedAt + CHILD_TTL_SECONDS,
			grant.identity.expiresAt,
		);
		if (expiresAt <= issuedAt) {
			throw new Error("Primary resource grant has expired");
		}

		const predicates = [
			`resource = ${JSON.stringify({
				userId: grant.identity.userId,
				path: `assets/${assetId}`,
			})}`,
			`window = ${JSON.stringify({ issuedAt, expiresAt })}`,
		];

		let signature = decodeBase64Url(grant.token.s64);
		for (const predicate of predicates) {
			signature = await this.crypto.hmacSha256(
				signature,
				this.encoder.encode(predicate),
			);
		}

		const child = {
			v: 2,
			...(grant.token.i64 ? { i64: grant.token.i64 } : { i: grant.token.i }),
			c: predicates.map((predicate) => ({
				i64: encodeBase64Url(this.encoder.encode(predicate)),
			})),
			s64: encodeBase64Url(signature),
		};

		const url = new URL(
			apiAssetPath(assetId).replace(/^\//, ""),
			this.apiBaseUrl,
		);
		url.searchParams.set(
			"resource_token",
			encodeBase64Url(this.encoder.encode(JSON.stringify(child))),
		);
		const resource: NativeResourceUrl = {
			url: url.toString(),
			expiresAt: expiresAt * 1000 - this.clockOffsetMs,
		};
		if (this.parent === grant) {
			this.setCachedUrl(cacheKey, resource);
		}
		return resource;
	}

	private serverNow(): number {
		return this.clockNow() + this.clockOffsetMs;
	}

	private serviceSignal(): AbortSignal {
		const signals: AbortSignal[] = [
			this.owner.signal,
			this.visibilityScope.signal,
		];
		if (this.activeLeases > 0) {
			signals.push(this.activity.signal);
		}
		return AbortSignal.any(signals);
	}

	private combinedSignal(extra?: AbortSignal): AbortSignal {
		const service = this.serviceSignal();
		return extra ? AbortSignal.any([service, extra]) : service;
	}

	private clearRenewalTimer(): void {
		if (this.renewalTimer !== undefined) {
			clearTimeout(this.renewalTimer);
			this.renewalTimer = undefined;
		}
	}

	private scheduleRenewal(): void {
		this.clearRenewalTimer();
		if (
			this.owner.signal.aborted ||
			!this.isVisible() ||
			this.activeLeases === 0 ||
			!this.parent ||
			this.renewalFailures >= MAX_TRANSIENT_RETRIES
		) {
			return;
		}
		const delayMs = this.renewalFailures
			? Math.min(60_000, 5000 * 2 ** (this.renewalFailures - 1))
			: Math.max(
					0,
					this.parent.expiresAt - this.serverNow() - PROACTIVE_RENEW_LEAD_MS,
				);
		this.renewalTimer = setTimeout(() => {
			this.renewalTimer = undefined;
			void this.obtainPrimaryGrant(true, this.combinedSignal()).catch(
				(error: unknown) => {
					if (!isTransientGrantError(error)) {
						return;
					}
					this.renewalFailures += 1;
					this.scheduleRenewal();
				},
			);
		}, delayMs);
	}

	private obtainPrimaryGrant(
		renew: boolean,
		signal: AbortSignal,
	): Promise<ParsedPrimaryGrant> {
		signal.throwIfAborted();
		if (
			!renew &&
			this.parent &&
			this.parent.expiresAt > this.serverNow() + 1000
		) {
			return Promise.resolve(this.parent);
		}
		if (!this.pending) {
			// Decouple the shared grant request from any individual caller's AbortSignal
			// so unmounting one row never cancels the grant fetch for sibling rows.
			const operationSignal = this.serviceSignal();
			operationSignal.throwIfAborted();
			const operation = this.issueWithRetry(operationSignal)
				.then((reply) => {
					operationSignal.throwIfAborted();
					const parsed = this.parsePrimaryGrant(reply);
					this.clockOffsetMs =
						parsed.identity.issuedAt * 1000 - this.clockNow();
					this.parent = parsed;
					this.derivedUrls.clear();
					this.pendingDerivations.clear();
					this.renewalFailures = 0;
					this.scheduleRenewal();
					return parsed;
				})
				.finally(() => {
					if (this.pending === operation) {
						this.pending = undefined;
					}
				});
			void operation.catch(() => undefined);
			this.pending = operation;
		}
		return raceWithSignal(this.pending, signal);
	}

	private async issueWithRetry(
		signal: AbortSignal,
	): Promise<AppCoreNativeResourceGrant> {
		for (let attempt = 0; ; attempt += 1) {
			try {
				return await this.issueGrant(signal);
			} catch (error) {
				signal.throwIfAborted();
				if (
					this.parent ||
					this.activeLeases === 0 ||
					!this.isVisible() ||
					attempt >= MAX_TRANSIENT_RETRIES ||
					!isTransientGrantError(error)
				) {
					throw error;
				}
				await waitWithSignal(5000 * 2 ** attempt, signal);
			}
		}
	}

	private parsePrimaryGrant(reply: unknown): ParsedPrimaryGrant {
		const validated = GrantReplySchema(reply);
		if (validated instanceof ArkErrors) {
			throw new Error(validated.summary);
		}
		const issuedAtMs = parseIsoTimestampMs(validated.issuedAt);
		const expiresAtMs = parseIsoTimestampMs(validated.expiresAt);
		const token = ParentMacaroonSchema(JSON.parse(validated.grant));
		if (
			token instanceof ArkErrors ||
			token.c.length !== 0 ||
			Boolean(token.i64) === Boolean(token.i)
		) {
			throw new Error("Invalid primary resource grant macaroon");
		}
		const encodedId = token.i64
			? this.decoder.decode(decodeBase64Url(token.i64))
			: token.i;
		if (!encodedId) {
			throw new Error("Missing primary resource grant identifier");
		}
		const identity = PrimaryIdentifierSchema(JSON.parse(encodedId));
		if (
			identity instanceof ArkErrors ||
			decodeBase64Url(token.s64).length !== 32 ||
			identity.expiresAt * 1000 !== expiresAtMs ||
			identity.issuedAt * 1000 !== issuedAtMs ||
			expiresAtMs <= issuedAtMs ||
			expiresAtMs - issuedAtMs > MAX_PRIMARY_TTL_MS
		) {
			throw new Error("Invalid primary resource grant contract");
		}
		return {
			token,
			identity,
			expiresAt: expiresAtMs,
		};
	}
}

function raceWithSignal<T>(
	promise: Promise<T>,
	signal?: AbortSignal,
): Promise<T> {
	if (!signal) {
		return promise;
	}
	if (signal.aborted) {
		return Promise.reject(signal.reason);
	}
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => {
			reject(signal.reason);
		};
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener("abort", onAbort);
				resolve(value);
			},
			(error) => {
				signal.removeEventListener("abort", onAbort);
				reject(error);
			},
		);
	});
}

function waitWithSignal(delayMs: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		signal.throwIfAborted();
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, delayMs);
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal.reason);
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}
