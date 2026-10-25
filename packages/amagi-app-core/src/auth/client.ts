import {
	ClientError,
	ClientErrorKind,
	type FoundationEnvironment,
	ResourceStatus,
	UserRecovery,
} from "@securitydept/client";
import { BackendOidcModeClient } from "@securitydept/token-set-context-client/backend-oidc-mode";
import { TokenSetAuthorizationErrorCode } from "@securitydept/token-set-context-client/orchestration";
import { BehaviorSubject, from, Subject } from "rxjs";
import { tryParseJson } from "../http/json";
import type { HttpService } from "../http/service";
import type { ClientApp, ClientInstallationLoader } from "../installation";
import { normalizeApiBaseUrl } from "../server-connection/settings";
import { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "../settings/client-settings";
import {
	normalizeSpokePreferences,
	type SpokePreferences,
} from "../spoke/preferences";
import type { StorageArea } from "../storage/service";
import { createAmagiAuthRoutePaths, normalizeOidcSource } from "./oidc";

export interface CreateAmagiAuthClientOptions {
	baseUrl: string;
	oidcSource?: string;
	clientApp: ClientApp;
	instanceStorage: StorageArea;
	loadInstallation: ClientInstallationLoader;
	environment: FoundationEnvironment;
	defaultPostAuthRedirectUri?: string;
	httpService: HttpService;
	/** Starts session restoration immediately on construction (`BackendOidcModeClient` `autoStart`). */
	autoStart?: boolean;
}

export interface LoginToAmagiOptions {
	postAuthRedirectUri?: string;
}

export interface LoadAmagiBoundUserInfoOptions {
	spokeAlias?: string;
	httpService?: HttpService;
}

export interface AmagiBoundUserInfoResponse {
	source: string;
	userInfo: Record<string, unknown>;
	principalResolution: unknown;
}

/**
 * Thin Amagi wrapper over SecurityDept's `BackendOidcModeClient`.
 * Exposes the SDK's native reactive resources (`authSnapshot`, `authResource`,
 * `authorizationHeaderValue`, `isAuthenticated`, `authEvents`) directly and
 * adds only Amagi's route conventions, principal binding (`POST /user-info`),
 * and unrecoverable-session cleanup.
 */
export class AmagiAuthClient implements Disposable {
	readonly source;
	readonly baseUrl;
	readonly paths;
	readonly authSnapshot;
	readonly authResource;
	readonly authorizationHeaderValue;
	readonly isAuthenticated;
	readonly authEvents;
	private readonly loginPending = new BehaviorSubject(false);
	readonly loginInFlight$ = this.loginPending.asObservable();
	private readonly sessionExpiredSubject = new Subject<void>();
	readonly sessionExpired$ = this.sessionExpiredSubject.asObservable();
	private readonly client: BackendOidcModeClient;
	private readonly resources: DisposableStack;
	private binding?: { header: string; ready: Promise<void> };
	private invalidatingSession: Promise<void> | null = null;

	constructor(private readonly options: CreateAmagiAuthClientOptions) {
		using rollback = new DisposableStack();
		this.source = normalizeOidcSource(options.oidcSource);
		this.baseUrl = normalizeApiBaseUrl(options.baseUrl);
		this.paths = createAmagiAuthRoutePaths({ oidcSource: this.source });
		rollback.defer(() => {
			this.binding = undefined;
			this.loginPending.complete();
			this.sessionExpiredSubject.complete();
		});
		this.client = rollback.adopt(
			BackendOidcModeClient.fromEnvironmentConfig({
				environment: options.environment,
				callbackRoutingKey: this.source,
				config: {
					baseUrl: this.baseUrl,
					...this.paths,
					autoStart: options.autoStart,
					defaultPostAuthRedirectUri: options.defaultPostAuthRedirectUri,
					persistence: {
						key: `amagi.auth:${options.clientApp}:${this.source}:${this.baseUrl}`,
					},
				},
			}),
			(client) => client.dispose(),
		);
		this.authSnapshot = this.client.authSnapshot;
		this.authResource = this.client.authResource;
		this.authorizationHeaderValue = this.client.authorizationHeaderValue;
		this.isAuthenticated = this.client.isAuthenticated;
		this.authEvents = this.client.authEvents;
		rollback.adopt(
			from(this.client.authResource.error).subscribe((error) => {
				if (error != null && isUnrecoverableSessionError(error)) {
					void this.invalidateSession();
				}
			}),
			(subscription) => subscription.unsubscribe(),
		);
		this.resources = rollback.move();
	}

	async start() {
		try {
			return await this.client.start();
		} catch (error) {
			if (isUnrecoverableSessionError(error)) {
				await this.invalidateSession();
				return null;
			}
			throw error;
		}
	}

	async invalidateSession(): Promise<void> {
		if (this.invalidatingSession) {
			return this.invalidatingSession;
		}
		const pending = (async () => {
			this.binding = undefined;
			try {
				await this.client.logout();
			} catch {
				// Best-effort clear of stale persisted session state.
			}
			this.loginPending.next(false);
			this.sessionExpiredSubject.next();
		})().finally(() => {
			if (this.invalidatingSession === pending) {
				this.invalidatingSession = null;
			}
		});
		this.invalidatingSession = pending;
		return pending;
	}

	private async readAuthorizationHeader(): Promise<string | null> {
		try {
			if (this.authSnapshot.get().status === ResourceStatus.Idle) {
				await this.start();
			}
			return (await this.authorizationHeaderValue.whenValue()) ?? null;
		} catch (error) {
			if (isUnrecoverableSessionError(error)) {
				await this.invalidateSession();
				return null;
			}
			throw error;
		}
	}

	async ensureBoundAuthorizationHeader(): Promise<string | null> {
		const header = await this.readAuthorizationHeader();
		if (!header) return null;
		if (this.binding?.header !== header) {
			const ready = this.loadBoundUserInfo().then(({ principalResolution }) => {
				if (
					typeof principalResolution !== "object" ||
					principalResolution === null ||
					!("status" in principalResolution) ||
					principalResolution.status !== "resolved"
				) {
					throw new Error(
						"The authenticated identity could not be bound to an Amagi account.",
					);
				}
			});
			this.binding = { header, ready };
		}
		const binding = this.binding;
		try {
			await binding.ready;
		} catch (error) {
			if (this.binding === binding) this.binding = undefined;
			if (isUnrecoverableSessionError(error)) {
				await this.invalidateSession();
				return null;
			}
			throw error;
		}
		return this.binding === binding &&
			(await this.readAuthorizationHeader()) === header
			? header
			: null;
	}

	private redirectUri(options: LoginToAmagiOptions) {
		return (
			options.postAuthRedirectUri ??
			this.options.defaultPostAuthRedirectUri ??
			this.options.environment.router?.currentUrl()?.toString()
		);
	}

	authorizeUrl(options: LoginToAmagiOptions = {}) {
		return this.client.authorizeUrl(this.redirectUri(options));
	}

	async login(options: LoginToAmagiOptions = {}) {
		this.loginPending.next(true);
		try {
			await this.client.loginWithRedirect({
				postAuthRedirectUri: this.redirectUri(options),
			});
		} catch (error) {
			this.loginPending.next(false);
			throw error;
		}
	}

	async logout() {
		this.binding = undefined;
		await this.client.logout();
		this.loginPending.next(false);
	}

	[Symbol.dispose](): void {
		this.resources.dispose();
	}

	/** Satisfies `@securitydept/token-set-context-client`'s registry cleanup contract. */
	dispose(): void {
		this[Symbol.dispose]();
	}

	async loadBoundUserInfo(
		loadOptions: LoadAmagiBoundUserInfoOptions = {},
	): Promise<AmagiBoundUserInfoResponse> {
		if (this.authSnapshot.get().status === ResourceStatus.Idle) {
			await this.start();
		}
		const [snapshot, header] = await Promise.all([
			this.authResource.whenValue(),
			this.authorizationHeaderValue.whenValue(),
		]);
		if (!header || !snapshot?.tokens.idToken)
			throw new Error(
				"Authenticated token-set state with an ID token is required.",
			);
		const storage = this.options.instanceStorage;
		const spokeAlias =
			loadOptions.spokeAlias ??
			normalizeSpokePreferences(
				(await storage.getJson<SpokePreferences>(
					APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
				)) ?? {},
			).spokeAlias;
		const spoke = {
			...(await this.options.loadInstallation({
				clientApp: this.options.clientApp,
				storage,
			})),
			displayAlias: spokeAlias || null,
		};
		const response = await (
			loadOptions.httpService ?? this.options.httpService
		).request({
			url: new URL(this.paths.userInfoPath.slice(1), this.baseUrl),
			method: "POST",
			headers: {
				accept: "application/json",
				authorization: header,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				id_token: snapshot.tokens.idToken,
				spoke,
			}),
		});

		const text = await response.text();
		const parsed = text ? tryParseJson(text) : null;
		if (!response.ok) {
			throw ClientError.fromHttpResponse({
				status: response.status,
				body: parsed,
			});
		}

		if (!isAmagiBoundUserInfoResponsePayload(parsed)) {
			throw new Error("amagi user-info endpoint returned an invalid payload");
		}

		return {
			source: parsed.source,
			userInfo: parsed.user_info,
			principalResolution: parsed.principal_resolution,
		};
	}
}

function isAmagiBoundUserInfoResponsePayload(value: unknown): value is {
	source: string;
	user_info: Record<string, unknown>;
	principal_resolution: unknown;
} {
	return (
		typeof value === "object" &&
		value !== null &&
		"source" in value &&
		typeof value.source === "string" &&
		"user_info" in value &&
		typeof value.user_info === "object" &&
		value.user_info !== null &&
		"principal_resolution" in value
	);
}

export function isUnrecoverableSessionError(error: unknown): boolean {
	if (typeof error !== "object" || error === null) return false;
	if ("status" in error && error.status === 401) return true;
	if (
		error instanceof ClientError &&
		(error.kind === ClientErrorKind.Unauthenticated ||
			error.recovery === UserRecovery.Reauthenticate)
	)
		return true;
	if (!("code" in error)) return false;
	switch (error.code) {
		case TokenSetAuthorizationErrorCode.InvalidGrant:
		case TokenSetAuthorizationErrorCode.InvalidToken:
		case "invalid_grant":
		case "invalid_token":
		case "unauthenticated":
		case "oidc_invalid_response":
			return true;
		default:
			return false;
	}
}
