import {
	type BootstrapBackendOidcModeClientOptions,
	bootstrapBackendOidcModeClient,
	buildAuthorizeUrlReturningToCurrent,
	type CreateBackendOidcModeBrowserClientOptions,
	createBackendOidcModeBrowserClient,
	createBackendOidcModeCallbackFragmentStore,
} from "@securitydept/token-set-context-client/backend-oidc-mode/web";
import type { AuthSnapshot } from "@securitydept/token-set-context-client/orchestration";
import {
	type AmagiAuthHost,
	AmagiAuthHost as AmagiAuthHostDomain,
	type AmagiAuthRoutePaths,
	createAmagiAuthRoutePaths,
	normalizeBaseUrl,
	normalizeOidcSource,
	type RecordStore,
	tryParseJson,
} from "./core";

export interface CreateAmagiAuthClientOptions {
	baseUrl: string;
	oidcSource?: string;
	host?: AmagiAuthHost;
	defaultPostAuthRedirectUri?: string;
	persistentStore?: RecordStore;
	sessionStore?: RecordStore;
	persistentStateKey?: string;
	transport?: CreateBackendOidcModeBrowserClientOptions["transport"];
	fetchTransport?: CreateBackendOidcModeBrowserClientOptions["fetchTransport"];
	scheduler?: CreateBackendOidcModeBrowserClientOptions["scheduler"];
	clock?: CreateBackendOidcModeBrowserClientOptions["clock"];
	logger?: CreateBackendOidcModeBrowserClientOptions["logger"];
	traceSink?: CreateBackendOidcModeBrowserClientOptions["traceSink"];
	resumeReconciliation?: CreateBackendOidcModeBrowserClientOptions["resumeReconciliation"];
	resumeReconciliationOptions?: CreateBackendOidcModeBrowserClientOptions["resumeReconciliationOptions"];
	fetchImpl?: typeof fetch;
}

export interface EnsureAmagiAuthReadyOptions {
	location?: BootstrapBackendOidcModeClientOptions["location"];
	history?: BootstrapBackendOidcModeClientOptions["history"];
}

export interface LoginToAmagiOptions {
	postAuthRedirectUri?: string;
	location?: Pick<Location, "href">;
	navigate?: (url: string) => void;
}

export interface LoadAmagiBoundUserInfoOptions {
	fetchImpl?: typeof fetch;
}

export interface AmagiBoundUserInfoResponse {
	source: string;
	userInfo: Record<string, unknown>;
	principalResolution: unknown;
}

export interface AmagiAuthClient {
	readonly baseUrl: string;
	readonly oidcSource: string;
	readonly paths: AmagiAuthRoutePaths;
	ensureReady(
		options?: EnsureAmagiAuthReadyOptions,
	): Promise<AuthSnapshot | null>;
	authSnapshot(): AuthSnapshot | null;
	authorizationHeader(): string | null;
	isAuthenticated(): boolean;
	createLoginUrl(options?: LoginToAmagiOptions): string;
	login(options?: LoginToAmagiOptions): string;
	logout(): Promise<void>;
	loadBoundUserInfo(
		options?: LoadAmagiBoundUserInfoOptions,
	): Promise<AmagiBoundUserInfoResponse>;
}

export function createAmagiAuthClient(
	options: CreateAmagiAuthClientOptions,
): AmagiAuthClient {
	const baseUrl = normalizeBaseUrl(options.baseUrl);
	const oidcSource = normalizeOidcSource(options.oidcSource);
	const host = options.host ?? AmagiAuthHostDomain.Dashboard;
	const paths = createAmagiAuthRoutePaths({ oidcSource });
	const persistentStateKey =
		options.persistentStateKey ??
		buildPersistentStateKey({ baseUrl, host, oidcSource });
	const callbackFragmentKey = `${persistentStateKey}:callback-fragment`;
	const sessionStore = options.sessionStore;
	const callbackFragmentStore = createBackendOidcModeCallbackFragmentStore({
		sessionStore,
		key: callbackFragmentKey,
	});
	const client = createBackendOidcModeBrowserClient({
		baseUrl,
		defaultPostAuthRedirectUri: options.defaultPostAuthRedirectUri,
		persistentStateKey,
		loginPath: paths.loginPath,
		refreshPath: paths.refreshPath,
		metadataRedeemPath: paths.metadataRedeemPath,
		userInfoPath: paths.userInfoPath,
		persistentStore: options.persistentStore,
		sessionStore,
		transport: options.transport,
		fetchTransport: options.fetchTransport,
		scheduler: options.scheduler,
		clock: options.clock,
		logger: options.logger,
		traceSink: options.traceSink,
		resumeReconciliation: options.resumeReconciliation,
		resumeReconciliationOptions: options.resumeReconciliationOptions,
	});
	const fetchImpl = options.fetchImpl ?? getBrowserFetch();
	let currentSnapshot: AuthSnapshot | null = client.state.get();

	return {
		baseUrl,
		oidcSource,
		paths,
		async ensureReady(readyOptions = {}) {
			const location = readyOptions.location ?? getBrowserLocation();
			const history = readyOptions.history ?? getBrowserHistory();

			if (location && history) {
				const result = await bootstrapBackendOidcModeClient(client, {
					location,
					history,
					callbackFragmentStore,
				});
				if (result.snapshot) {
					client.restoreState(result.snapshot);
				}
				currentSnapshot = result.snapshot;
				return result.snapshot;
			}

			currentSnapshot = await client.restorePersistedState();
			return currentSnapshot;
		},
		authSnapshot() {
			return currentSnapshot;
		},
		authorizationHeader() {
			return currentSnapshot
				? `Bearer ${currentSnapshot.tokens.accessToken}`
				: null;
		},
		isAuthenticated() {
			return currentSnapshot !== null;
		},
		createLoginUrl(loginOptions = {}) {
			if (loginOptions.postAuthRedirectUri) {
				return client.authorizeUrl(loginOptions.postAuthRedirectUri);
			}

			if (options.defaultPostAuthRedirectUri) {
				return client.authorizeUrl(options.defaultPostAuthRedirectUri);
			}

			const location = loginOptions.location ?? getBrowserLocation();
			if (!location) {
				throw new Error(
					"postAuthRedirectUri is required when no browser location is available.",
				);
			}

			return buildAuthorizeUrlReturningToCurrent(client, location);
		},
		login(loginOptions = {}) {
			const loginUrl = this.createLoginUrl(loginOptions);
			if (loginOptions.navigate) {
				loginOptions.navigate(loginUrl);
			} else if (typeof globalThis.location?.assign === "function") {
				globalThis.location.assign(loginUrl);
			}
			return loginUrl;
		},
		async logout() {
			await callbackFragmentStore.clear();
			await client.clearState();
			currentSnapshot = null;
		},
		async loadBoundUserInfo(loadOptions = {}) {
			const snapshot = currentSnapshot;
			const header = this.authorizationHeader();

			if (!header || !snapshot?.tokens.idToken) {
				throw new Error(
					"authenticated token-set state with idToken is required before loading bound user info.",
				);
			}

			const response = await (loadOptions.fetchImpl ?? fetchImpl)(
				new URL(paths.userInfoPath, baseUrl),
				{
					method: "POST",
					headers: {
						accept: "application/json",
						authorization: header,
						"content-type": "application/json",
					},
					body: JSON.stringify({ id_token: snapshot.tokens.idToken }),
				},
			);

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
		},
	};
}

function buildPersistentStateKey(options: {
	baseUrl: string;
	host: AmagiAuthHost;
	oidcSource: string;
}): string {
	return `amagi.auth:${options.host}:${options.oidcSource}:${options.baseUrl}`;
}

function getBrowserLocation(): Pick<Location, "href" | "hash"> | undefined {
	if (typeof globalThis.location?.href !== "string") {
		return undefined;
	}

	return {
		href: globalThis.location.href,
		hash: globalThis.location.hash,
	};
}

function getBrowserHistory(): Pick<History, "replaceState"> | undefined {
	if (typeof globalThis.history?.replaceState !== "function") {
		return undefined;
	}

	return {
		replaceState: globalThis.history.replaceState.bind(globalThis.history),
	};
}

function getBrowserFetch(): typeof fetch {
	if (typeof globalThis.fetch !== "function") {
		throw new Error("fetch is not available in the current environment.");
	}

	return globalThis.fetch.bind(globalThis);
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
