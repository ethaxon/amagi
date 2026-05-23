import { createAppCoreHostProviders } from "../infra/app";
import {
	AuthSourceSessionStatus,
	type AuthSourceSessionView,
	type ClientMeta,
	type ClientSettingsV1,
	ConnectionStatus,
	createAmagiAuthRoutePaths,
	defaultClientSettings,
} from "../infra/auth";
import { provideAuth } from "../infra/auth/service";
import type { AmagiAuthClient } from "../infra/auth/web";
import { provideEndpoints } from "../infra/endpoints/service";
import { provideSettings } from "../infra/settings/service";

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
			createAuthClient: ({ source, settings }) => {
				const client: AmagiAuthClient = {
					baseUrl: settings.apiBaseUrl,
					oidcSource: source,
					paths: createAmagiAuthRoutePaths({ oidcSource: source }),
					async ensureReady() {
						await options.onEnsureReady?.(source);
						return authSnapshotForSession(options.snapshot.sessions[source]);
					},
					authSnapshot() {
						return authSnapshotForSession(options.snapshot.sessions[source]);
					},
					authorizationHeader() {
						return (
							options.snapshot.sessions[source]?.authorizationHeader ?? null
						);
					},
					isAuthenticated() {
						const session = options.snapshot.sessions[source];
						return (
							session?.status === AuthSourceSessionStatus.Authenticated &&
							typeof session.authorizationHeader === "string" &&
							session.authorizationHeader.trim().length > 0
						);
					},
					createLoginUrl() {
						return `https://example.test/login/${source}`;
					},
					login() {
						options.onLogin?.(source);
						return `https://example.test/login/${source}`;
					},
					async logout() {
						await options.onLogout?.(source);
					},
					async loadBoundUserInfo() {
						throw new Error(
							"test auth client does not implement loadBoundUserInfo",
						);
					},
				};

				return {
					source,
					client,
				};
			},
		}),
		...provideSettings({
			initializer: () => options.snapshot.settings,
		}),
		...provideEndpoints({
			fetchImpl,
			initializer: () => ({
				apiBaseUrl: options.snapshot.settings.apiBaseUrl,
				meta: options.snapshot.meta,
				connectionStatus: options.snapshot.connectionStatus,
				connectionMessage: options.snapshot.connectionMessage,
			}),
			refreshOnInitialize: false,
		}),
		...provideAuth({
			initialSessions: options.snapshot.sessions,
			startOnInitialize: false,
		}),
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
