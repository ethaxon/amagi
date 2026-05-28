import {
	type BootstrapBackendOidcModeClientOptions,
	bootstrapBackendOidcModeClient,
	buildAuthorizeUrlReturningToCurrent,
	type CreateBackendOidcModeBrowserClientOptions,
	createBackendOidcModeBrowserClient,
	createBackendOidcModeCallbackFragmentStore,
} from "@securitydept/token-set-context-client/backend-oidc-mode/web";
import type { AuthSnapshot } from "@securitydept/token-set-context-client/orchestration";
import { isEqual } from "es-toolkit";
import {
	BehaviorSubject,
	combineLatest,
	distinctUntilChanged,
	map,
	type Observable,
	of,
	shareReplay,
} from "rxjs";
import type { EndpointsSnapshot } from "../endpoints/service";
import { createFetchHttpService, type HttpService } from "../http/service";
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
import type { AuthSourceSessionView } from "./session";
import {
	AuthSourceRuntimePhase,
	type AuthSourceRuntimeState,
	createIdleRuntimeState,
	deriveSessionView,
	signalToObservable,
} from "./utils";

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
	httpService?: HttpService;
	endpointSnapshot$?: Observable<EndpointsSnapshot | null>;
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
	httpService?: HttpService;
}

export interface AmagiBoundUserInfoResponse {
	source: string;
	userInfo: Record<string, unknown>;
	principalResolution: unknown;
}

export class AmagiAuthClient {
	readonly source: string;
	readonly baseUrl: string;
	readonly oidcSource: string;
	readonly paths: AmagiAuthRoutePaths;
	readonly snapshot$: Observable<AuthSnapshot | null>;
	readonly authorizationHeader$: Observable<string | null>;
	readonly runtimeState$: Observable<AuthSourceRuntimeState>;
	readonly session$: Observable<AuthSourceSessionView>;
	readonly isAuthenticated$: Observable<boolean>;

	private readonly callbackFragmentStore;
	private readonly browserClient;
	private readonly httpService: HttpService;
	private readonly endpointSnapshot$: Observable<EndpointsSnapshot | null>;
	private readonly defaultPostAuthRedirectUri?: string;
	private readonly runtimeStateSubject =
		new BehaviorSubject<AuthSourceRuntimeState>(createIdleRuntimeState());
	private ensureReadyPromise: Promise<AuthSnapshot | null> | null = null;

	constructor(options: CreateAmagiAuthClientOptions) {
		this.baseUrl = normalizeBaseUrl(options.baseUrl);
		this.oidcSource = normalizeOidcSource(options.oidcSource);
		this.source = this.oidcSource;
		this.paths = createAmagiAuthRoutePaths({ oidcSource: this.oidcSource });
		this.defaultPostAuthRedirectUri = options.defaultPostAuthRedirectUri;
		this.endpointSnapshot$ = options.endpointSnapshot$ ?? of(null);
		this.httpService = options.httpService ?? createFetchHttpService();

		const host = options.host ?? AmagiAuthHostDomain.Dashboard;
		const persistentStateKey =
			options.persistentStateKey ??
			buildPersistentStateKey({
				baseUrl: this.baseUrl,
				host,
				oidcSource: this.oidcSource,
			});
		const callbackFragmentKey = `${persistentStateKey}:callback-fragment`;

		this.callbackFragmentStore = createBackendOidcModeCallbackFragmentStore({
			sessionStore: options.sessionStore,
			key: callbackFragmentKey,
		});
		this.browserClient = createBackendOidcModeBrowserClient({
			baseUrl: this.baseUrl,
			defaultPostAuthRedirectUri: this.defaultPostAuthRedirectUri,
			persistentStateKey,
			loginPath: this.paths.loginPath,
			refreshPath: this.paths.refreshPath,
			metadataRedeemPath: this.paths.metadataRedeemPath,
			userInfoPath: this.paths.userInfoPath,
			persistentStore: options.persistentStore,
			sessionStore: options.sessionStore,
			transport: options.transport,
			fetchTransport: options.fetchTransport,
			scheduler: options.scheduler,
			clock: options.clock,
			logger: options.logger,
			traceSink: options.traceSink,
			resumeReconciliation: options.resumeReconciliation,
			resumeReconciliationOptions: options.resumeReconciliationOptions,
		});

		this.snapshot$ = signalToObservable(this.browserClient.state).pipe(
			distinctUntilChanged(),
			shareReplay({ bufferSize: 1, refCount: true }),
		);
		this.authorizationHeader$ = this.snapshot$.pipe(
			map(formatAuthorizationHeader),
			distinctUntilChanged(),
			shareReplay({ bufferSize: 1, refCount: true }),
		);
		this.runtimeState$ = this.runtimeStateSubject.asObservable().pipe(
			distinctUntilChanged((left, right) => isEqual(left, right)),
			shareReplay({ bufferSize: 1, refCount: true }),
		);
		this.session$ = combineLatest([
			this.snapshot$,
			this.authorizationHeader$,
			this.runtimeState$,
			this.endpointSnapshot$,
		]).pipe(
			map(([snapshot, authorizationHeader, runtimeState, endpointSnapshot]) =>
				deriveSessionView({
					source: this.source,
					endpointSnapshot,
					handleState: {
						source: this.source,
						snapshot,
						authorizationHeader,
					},
					runtimeState,
				}),
			),
			distinctUntilChanged((left, right) => isEqual(left, right)),
			shareReplay({ bufferSize: 1, refCount: true }),
		);
		this.isAuthenticated$ = this.snapshot$.pipe(
			map((snapshot) => snapshot !== null),
			distinctUntilChanged(),
			shareReplay({ bufferSize: 1, refCount: true }),
		);
	}

	async ensureReady(
		options: EnsureAmagiAuthReadyOptions = {},
	): Promise<AuthSnapshot | null> {
		if (this.ensureReadyPromise) {
			return this.ensureReadyPromise;
		}

		if (this.currentRuntimeState.phase === AuthSourceRuntimePhase.Ready) {
			return this.authSnapshot();
		}

		const ensureReadyPromise = this.runEnsureReady(options).finally(() => {
			if (this.ensureReadyPromise === ensureReadyPromise) {
				this.ensureReadyPromise = null;
			}
		});
		this.ensureReadyPromise = ensureReadyPromise;
		return ensureReadyPromise;
	}

	authSnapshot(): AuthSnapshot | null {
		return this.browserClient.state.get();
	}

	authorizationHeader(): string | null {
		return formatAuthorizationHeader(this.authSnapshot());
	}

	isAuthenticated(): boolean {
		return this.authSnapshot() !== null;
	}

	createLoginUrl(loginOptions: LoginToAmagiOptions = {}): string {
		const postAuthRedirectUri = this.resolvePostAuthRedirectUri(loginOptions);
		if (postAuthRedirectUri) {
			return this.browserClient.authorizeUrl(postAuthRedirectUri);
		}

		const location = loginOptions.location ?? getBrowserLocation();
		if (!location) {
			throw new Error(
				"postAuthRedirectUri is required when no browser location is available.",
			);
		}

		return buildAuthorizeUrlReturningToCurrent(this.browserClient, location);
	}

	login(loginOptions: LoginToAmagiOptions = {}): string {
		this.setRuntimeState({
			phase: AuthSourceRuntimePhase.Authenticating,
			message: null,
		});

		const loginUrl = this.createLoginUrl(loginOptions);
		if (loginOptions.navigate) {
			loginOptions.navigate(loginUrl);
		} else if (typeof globalThis.location?.assign === "function") {
			globalThis.location.assign(loginUrl);
		}

		return loginUrl;
	}

	async logout(): Promise<void> {
		await this.callbackFragmentStore.clear();
		await this.browserClient.clearState();
		this.setRuntimeState({
			phase: AuthSourceRuntimePhase.Ready,
			message: null,
		});
	}

	dispose(): void {
		this.ensureReadyPromise = null;
		this.runtimeStateSubject.complete();
	}

	async loadBoundUserInfo(
		loadOptions: LoadAmagiBoundUserInfoOptions = {},
	): Promise<AmagiBoundUserInfoResponse> {
		const { header, snapshot } = this.requireBoundUserInfoContext();
		const response = await (
			loadOptions.httpService ?? this.httpService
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

	protected setRuntimeState(nextState: AuthSourceRuntimeState): void {
		if (isEqual(this.currentRuntimeState, nextState)) {
			return;
		}

		this.runtimeStateSubject.next(nextState);
	}

	private get currentRuntimeState(): AuthSourceRuntimeState {
		return this.runtimeStateSubject.getValue();
	}

	private async runEnsureReady(
		options: EnsureAmagiAuthReadyOptions,
	): Promise<AuthSnapshot | null> {
		this.setRuntimeState({
			phase: AuthSourceRuntimePhase.Synchronizing,
			message: null,
		});

		try {
			const location = options.location ?? getBrowserLocation();
			const history = options.history ?? getBrowserHistory();

			if (location && history) {
				const result = await bootstrapBackendOidcModeClient(
					this.browserClient,
					{
						location,
						history,
						callbackFragmentStore: this.callbackFragmentStore,
					},
				);
				if (result.snapshot) {
					this.browserClient.restoreState(result.snapshot);
				}
			} else {
				await this.browserClient.restorePersistedState();
			}

			this.setRuntimeState({
				phase: AuthSourceRuntimePhase.Ready,
				message: null,
			});
			return this.authSnapshot();
		} catch (error) {
			this.setRuntimeState({
				phase: AuthSourceRuntimePhase.Error,
				message: error instanceof Error ? error.message : String(error),
			});
			throw error;
		}
	}

	private resolvePostAuthRedirectUri(
		loginOptions: LoginToAmagiOptions,
	): string | undefined {
		return loginOptions.postAuthRedirectUri ?? this.defaultPostAuthRedirectUri;
	}

	private requireBoundUserInfoContext(): {
		snapshot: AuthSnapshot & { tokens: { idToken: string } };
		header: string;
	} {
		const snapshot = this.authSnapshot();
		const header = formatAuthorizationHeader(snapshot);

		if (!header || !snapshot?.tokens.idToken) {
			throw new Error(
				"authenticated token-set state with idToken is required before loading bound user info.",
			);
		}

		return {
			snapshot: snapshot as AuthSnapshot & { tokens: { idToken: string } },
			header,
		};
	}
}

function formatAuthorizationHeader(
	snapshot: AuthSnapshot | null,
): string | null {
	return snapshot ? `Bearer ${snapshot.tokens.accessToken}` : null;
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
