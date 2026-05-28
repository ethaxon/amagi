import {
	BehaviorSubject,
	combineLatest,
	distinctUntilChanged,
	map,
} from "rxjs";
import { isEqual } from "es-toolkit";

import { createAppCoreHostProviders } from "../infra/app";
import {
	AuthSourceSessionStatus,
	type AuthSourceSessionView,
	createAmagiAuthRoutePaths,
} from "../infra/auth";
import { AmagiAuthClient } from "../infra/auth/client";
import { provideAuth } from "../infra/auth/service";
import {
	AuthSourceRuntimePhase,
	createIdleRuntimeState,
	deriveSessionView,
} from "../infra/auth/utils";
import {
	type ClientMeta,
	ConnectionStatus,
	provideEndpoints,
} from "../infra/endpoints";
import { provideFetchHttpService } from "../infra/http";
import {
	type ClientSettingsV1,
	defaultClientSettings,
	provideSettings,
} from "../infra/settings";
import {
	createMemoryStorageService,
	provideStorageService,
} from "../infra/storage/service";

export interface AppCoreTestSnapshot {
	settings: ClientSettingsV1;
	meta: ClientMeta | null;
	connectionStatus: ConnectionStatus;
	connectionMessage: string | null;
	sessions: Record<string, AuthSourceSessionView>;
}

export function createTestSnapshot(
	overrides: Partial<AppCoreTestSnapshot> = {},
): AppCoreTestSnapshot {
	return {
		settings: {
			...defaultClientSettings("http://127.0.0.1:7800"),
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
		},
		meta: null,
		connectionStatus: ConnectionStatus.Unknown,
		connectionMessage: null,
		sessions: {},
		...overrides,
	};
}

export function createTestHostProviders(options: {
	snapshot: AppCoreTestSnapshot;
	fetchImpl?: typeof fetch;
	onEnsureReady?: (source: string) => void | Promise<void>;
	onLogin?: (source: string) => void;
	onLogout?: (source: string) => void | Promise<void>;
}) {
	const fetchImpl =
		options.fetchImpl ?? createFetchFromSnapshot(options.snapshot);

	return [
		...createAppCoreHostProviders({
			createAuthClient: ({ source, settings, endpointSnapshot$ }) => {
				const readSnapshot = () =>
					authSnapshotForSession(options.snapshot.sessions[source]);
				const snapshot$ = new BehaviorSubject(
					typeof options.onEnsureReady === "function" ? null : readSnapshot(),
				);
				const runtimeState$ = new BehaviorSubject(createIdleRuntimeState());
				const syncSnapshot = () => {
					snapshot$.next(readSnapshot());
				};
				const getAuthorizationHeader = () => {
					const snapshot = snapshot$.getValue();
					return snapshot ? `Bearer ${snapshot.tokens.accessToken}` : null;
				};
				const getIsAuthenticated = () => snapshot$.getValue() !== null;

				const client = Object.assign(
					Object.create(AmagiAuthClient.prototype) as AmagiAuthClient,
					{
						source,
						baseUrl: settings.apiBaseUrl,
						oidcSource: source,
						paths: createAmagiAuthRoutePaths({ oidcSource: source }),
						snapshot$,
						authorizationHeader$: snapshot$.pipe(
							map((snapshot) =>
								snapshot ? `Bearer ${snapshot.tokens.accessToken}` : null,
							),
							distinctUntilChanged(),
						),
						isAuthenticated$: snapshot$.pipe(
							map((snapshot) => snapshot !== null),
							distinctUntilChanged(),
						),
						runtimeState$,
						session$: combineLatest([
							snapshot$,
							snapshot$.pipe(
								map((snapshot) =>
									snapshot ? `Bearer ${snapshot.tokens.accessToken}` : null,
								),
								distinctUntilChanged(),
							),
							runtimeState$,
							endpointSnapshot$,
						]).pipe(
							map(
								([
									snapshot,
									authorizationHeader,
									runtimeState,
									endpointSnapshot,
								]) =>
									deriveSessionView({
										source,
										endpointSnapshot,
										handleState: {
											source,
											snapshot,
											authorizationHeader,
										},
										runtimeState,
									}),
							),
							distinctUntilChanged(isEqual),
						),
						async ensureReady() {
							runtimeState$.next({
								phase: AuthSourceRuntimePhase.Synchronizing,
								message: null,
							});
							await options.onEnsureReady?.(source);
							syncSnapshot();
							runtimeState$.next({
								phase: AuthSourceRuntimePhase.Ready,
								message: null,
							});
							return snapshot$.getValue();
						},
						authSnapshot: () => snapshot$.getValue(),
						authorizationHeader: getAuthorizationHeader,
						isAuthenticated: getIsAuthenticated,
						createLoginUrl() {
							return `https://example.test/login/${source}`;
						},
						login() {
							options.onLogin?.(source);
							runtimeState$.next({
								phase: AuthSourceRuntimePhase.Authenticating,
								message: null,
							});
							syncSnapshot();
							return `https://example.test/login/${source}`;
						},
						async logout() {
							await options.onLogout?.(source);
							syncSnapshot();
							runtimeState$.next({
								phase: AuthSourceRuntimePhase.Ready,
								message: null,
							});
						},
						async loadBoundUserInfo() {
							throw new Error(
								"test auth client does not implement loadBoundUserInfo",
							);
						},
					},
				);

				return client;
			},
		}),
		provideStorageService(createMemoryStorageService()),
		...provideSettings({
			initializer: () => options.snapshot.settings,
		}),
		provideFetchHttpService({ fetchImpl }),
		...provideEndpoints(),
		...provideAuth(),
	];
}

function createFetchFromSnapshot(snapshot: AppCoreTestSnapshot): typeof fetch {
	return async (..._args) => {
		if (
			snapshot.connectionStatus === ConnectionStatus.Reachable &&
			snapshot.meta !== null
		) {
			return new Response(JSON.stringify(snapshot.meta), {
				status: 200,
				headers: {
					"content-type": "application/json",
				},
			});
		}

		throw new Error(snapshot.connectionMessage ?? "endpoint is unreachable");
	};
}

function authSnapshotForSession(
	session: AuthSourceSessionView | undefined,
): ReturnType<AmagiAuthClient["authSnapshot"]> {
	if (
		session?.status !== AuthSourceSessionStatus.Authenticated ||
		typeof session.authorizationHeader !== "string" ||
		session.authorizationHeader.trim().length === 0
	) {
		return null;
	}

	return {
		metadata: {
			principal: {
				displayName: session.displayName,
				subject: session.subject ?? "test-subject",
			},
		},
		tokens: {
			accessToken: session.authorizationHeader.replace(/^Bearer\s+/i, ""),
			idToken: "test-id-token",
		},
	};
}
