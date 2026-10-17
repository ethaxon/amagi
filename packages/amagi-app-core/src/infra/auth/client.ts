import {
	createFoundationEnvironment,
	type FoundationEnvironment,
	ResourceStatus,
	type StorageTrait,
	SYMBOL_DISPOSE,
} from "@securitydept/client";
import { createEnvironmentForNativeWeb } from "@securitydept/client/web";
import { BackendOidcModeClient } from "@securitydept/token-set-context-client/backend-oidc-mode";
import {
	TokenSetClientInitializationMode,
	type TokenSetClientRegistryEntry,
	TokenSetRequirementKind,
} from "@securitydept/token-set-context-client/registry";
import { BehaviorSubject, distinctUntilChanged, filter, from, map } from "rxjs";
import type { HttpService } from "../http/service";
import { normalizeSettingsApiBaseUrl } from "../settings/core";
import {
	type AmagiAuthHost,
	createAmagiAuthRoutePaths,
	normalizeOidcSource,
	tryParseJson,
} from "./core";

export interface CreateAmagiAuthClientOptions {
	baseUrl: string;
	oidcSource?: string;
	host: AmagiAuthHost;
	environment: FoundationEnvironment;
	defaultPostAuthRedirectUri?: string;
	httpService: HttpService;
}

export function createAmagiAuthEnvironment(capabilities: {
	persistentStorage: StorageTrait;
	sessionStorage: StorageTrait;
}): FoundationEnvironment {
	return typeof window === "undefined"
		? createFoundationEnvironment(capabilities)
		: createEnvironmentForNativeWeb(capabilities);
}

export type AmagiAuthClientEntry = TokenSetClientRegistryEntry<AmagiAuthClient>;

export function createAmagiAuthClientEntry(
	options: CreateAmagiAuthClientOptions,
): AmagiAuthClientEntry {
	const source = normalizeOidcSource(options.oidcSource);
	return {
		meta: {
			clientKey: source,
			initialization: TokenSetClientInitializationMode.Lazy,
			requirementKind: TokenSetRequirementKind.BackendOidc,
			callbackUrl: options.defaultPostAuthRedirectUri,
			urlPatterns: [],
		},
		clientFactory: () => new AmagiAuthClient(options),
	};
}

export interface LoginToAmagiOptions {
	postAuthRedirectUri?: string;
}

export interface LoadAmagiBoundUserInfoOptions {
	httpService?: HttpService;
}

export interface AmagiBoundUserInfoResponse {
	source: string;
	userInfo: Record<string, unknown>;
	principalResolution: unknown;
}

export class AmagiAuthClient {
	readonly source;
	readonly baseUrl;
	readonly paths;
	readonly authEvents;
	readonly snapshot$;
	readonly authorizationHeader$;
	readonly isAuthenticated$;
	readonly syncSettled$;
	readonly syncInFlight$;
	readonly lastSyncError$;
	private readonly loginPending = new BehaviorSubject(false);
	readonly loginInFlight$ = this.loginPending.asObservable();
	private readonly client: BackendOidcModeClient;
	private binding?: { header: string; ready: Promise<void> };

	constructor(private readonly options: CreateAmagiAuthClientOptions) {
		this.source = normalizeOidcSource(options.oidcSource);
		this.baseUrl = normalizeSettingsApiBaseUrl(options.baseUrl);
		this.paths = createAmagiAuthRoutePaths({ oidcSource: this.source });
		this.client = BackendOidcModeClient.fromEnvironmentConfig({
			environment: options.environment,
			callbackRoutingKey: this.source,
			config: {
				baseUrl: this.baseUrl,
				...this.paths,
				defaultPostAuthRedirectUri: options.defaultPostAuthRedirectUri,
				persistence: {
					key: `amagi.auth:${options.host}:${this.source}:${this.baseUrl}`,
				},
			},
		});
		this.authEvents = this.client.authEvents;
		const state$ = from(this.client.authSnapshot);
		this.snapshot$ = state$.pipe(
			map((s) =>
				s.status === ResourceStatus.Resolved ||
				s.status === ResourceStatus.Reloading
					? s.value
					: null,
			),
			distinctUntilChanged(),
		);
		this.authorizationHeader$ = from(this.client.authorizationHeaderValue).pipe(
			filter(
				(s) =>
					s.status !== ResourceStatus.Idle &&
					s.status !== ResourceStatus.Loading,
			),
			map((s) =>
				s.status === ResourceStatus.Resolved ||
				s.status === ResourceStatus.Reloading
					? (s.value ?? null)
					: null,
			),
			distinctUntilChanged(),
		);
		this.isAuthenticated$ = from(this.client.isAuthenticated).pipe(
			filter(
				(s) =>
					s.status !== ResourceStatus.Idle &&
					s.status !== ResourceStatus.Loading,
			),
			map(
				(s) =>
					(s.status === ResourceStatus.Resolved ||
						s.status === ResourceStatus.Reloading) &&
					s.value,
			),
			distinctUntilChanged(),
		);
		this.syncSettled$ = state$.pipe(
			map(
				(s) =>
					s.status !== ResourceStatus.Idle &&
					s.status !== ResourceStatus.Loading,
			),
			distinctUntilChanged(),
		);
		this.syncInFlight$ = from(this.client.authResource.isLoading);
		this.lastSyncError$ = from(this.client.authResource.error).pipe(
			map((error) =>
				error == null
					? null
					: error instanceof Error
						? error.message
						: String(error),
			),
			distinctUntilChanged(),
		);
	}

	async ensureReady() {
		await this.client.start();
		return this.client.authResource.whenValue();
	}

	async ensureAuthorizationHeader() {
		await this.ensureReady();
		return (await this.client.authorizationHeaderValue.whenValue()) ?? null;
	}

	async ensureBoundAuthorizationHeader(): Promise<string | null> {
		const header = await this.ensureAuthorizationHeader();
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
			throw error;
		}
		return this.binding === binding &&
			(await this.ensureAuthorizationHeader()) === header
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

	createLoginUrl(options: LoginToAmagiOptions = {}) {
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

	[SYMBOL_DISPOSE]() {
		this.dispose();
	}

	dispose() {
		this.binding = undefined;
		this.client.dispose();
		this.loginPending.complete();
	}

	async loadBoundUserInfo(
		loadOptions: LoadAmagiBoundUserInfoOptions = {},
	): Promise<AmagiBoundUserInfoResponse> {
		const snapshot = await this.ensureReady();
		const header = await this.client.authorizationHeaderValue.whenValue();
		if (!header || !snapshot?.tokens.idToken)
			throw new Error(
				"Authenticated token-set state with an ID token is required.",
			);
		const response = await (
			loadOptions.httpService ?? this.options.httpService
		).request({
			url: new URL(this.paths.userInfoPath, this.baseUrl),
			method: "POST",
			headers: {
				accept: "application/json",
				authorization: header,
				"content-type": "application/json",
			},
			body: JSON.stringify({ id_token: snapshot.tokens.idToken }),
		});

		const text = await response.text();
		const parsed = text ? tryParseJson(text) : null;
		if (!response.ok) {
			throw new Error(text || `${response.status} ${response.statusText}`);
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
