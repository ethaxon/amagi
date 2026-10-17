import {
	createEnvironmentForTest,
	createRouterForTest,
	createStorageForTest,
} from "@securitydept/client/test";
import type { TokenSetAuthSnapshot } from "@securitydept/token-set-context-client/orchestration";
import type { AppHostOptions } from "../infra/app";

import {
	AmagiAuthHost,
	type AuthSourceSessionSignals,
	createAmagiAuthClientEntry,
} from "../infra/auth";
import { type ClientMeta, ConnectionStatus } from "../infra/endpoints";
import {
	type ClientSettingsV1,
	defaultClientSettings,
} from "../infra/settings";
import { createMemoryStorageService } from "../infra/storage/service";

export interface AppCoreTestSnapshot {
	settings: ClientSettingsV1;
	meta: ClientMeta | null;
	connectionStatus: ConnectionStatus;
	connectionMessage: string | null;
	sessions: Record<string, AuthSourceSessionSignals>;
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

export function testHostOptions(options: {
	snapshot: AppCoreTestSnapshot;
	fetchImpl?: typeof fetch;
	onEnsureReady?: (source: string) => void | Promise<void>;
	onLogin?: (source: string) => void;
	onLogout?: (source: string) => void | Promise<void>;
}): AppHostOptions {
	const fetchImpl =
		options.fetchImpl ?? createFetchFromSnapshot(options.snapshot);

	return {
		createAuthEntry: ({ source, settings }) => {
			const store = createStorageForTest();
			const environment = createEnvironmentForTest({
				router: createRouterForTest({
					onNavigate: () => options.onLogin?.(source),
				}),
				persistentStorage: {
					...store,
					async get() {
						await options.onEnsureReady?.(source);
						const value = authSnapshotForSession(
							options.snapshot.sessions[source],
						);
						return (
							value &&
							JSON.stringify({ version: 1, storedAt: Date.now(), value })
						);
					},
					async remove(key) {
						await options.onLogout?.(source);
						await store.remove(key);
					},
				},
			});
			return createAmagiAuthClientEntry({
				baseUrl: settings.apiBaseUrl,
				oidcSource: source,
				host: AmagiAuthHost.Test,
				httpService: {
					request: async () => new Response(null, { status: 500 }),
				},
				defaultPostAuthRedirectUri: `https://example.test/post-auth/${source}`,
				environment,
			});
		},
		storageService: createMemoryStorageService(),
		settingsInitializer: () => options.snapshot.settings,
		fetchImpl,
		manualSync: null,
		createDashboardClient: () => () => null,
	};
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
	session: AuthSourceSessionSignals | undefined,
): TokenSetAuthSnapshot | null {
	if (
		typeof session?.authorizationHeader !== "string" ||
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
