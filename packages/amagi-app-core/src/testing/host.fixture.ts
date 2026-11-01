import {
	createEnvironmentForTest,
	createRouterForTest,
	createStorageForTest,
} from "@securitydept/client/test";
import type { TokenSetAuthSnapshot } from "@securitydept/token-set-context-client/orchestration";
import * as Layer from "effect/Layer";
import type { AppCoreApiClientFactory } from "../api-client";
import {
	ApiClient,
	type AppCoreHostConfig,
	AuthEntryFactory,
	CaptureRequest,
	createPresentationForWeb,
	HostConfig,
	httpLayer,
	InstallationLoader,
	LocalBookmarkSync,
	OriginPermission,
	ScheduledSync,
	SettingsInitializer,
	Storage,
	TabCapture,
	WebAuthn,
} from "../app";
import { createAmagiAuthClientEntry } from "../auth";
import type { AppCoreAuthEntryFactory } from "../auth/service";
import { createWebAuthnClient, type WebAuthnClient } from "../auth/webauthn";
import type { AppCoreCapturedPage, AppCoreTabCaptureClient } from "../capture";
import { createCryptoServiceForStd } from "../crypto";
import { ClientApp, loadInstallationForWeb } from "../installation";
import { type ClientMeta, ConnectionStatus } from "../server-connection";
import {
	type AppCoreSettingsInitializer,
	type ClientSettings,
	defaultClientSettings,
} from "../settings";
import {
	createMemoryStorageService,
	type StorageService,
} from "../storage/service";
import type { LocalBookmarkSyncClient, ScheduledSyncClient } from "../sync";

const hostCrypto = createCryptoServiceForStd();
export const testHostConfig = {
	clientAppLabel: "settings.dashboardClient",
	surfaceName: "Test client",
	crypto: hostCrypto,
	presentation: createPresentationForWeb({ crypto: hostCrypto }),
	openExternalUrl: () => {},
	clientApp: ClientApp.Dashboard,
	authenticatedHomePath: "/libraries",
} satisfies AppCoreHostConfig;

interface AuthSessionFixture {
	source: string;
	displayName: string;
	subject: string | null;
	authorizationHeader: string | null;
	syncSettled: boolean;
	syncInFlight: boolean;
	loginInFlight: boolean;
	lastSyncError: string | null;
}

export interface AppCoreTestSnapshot {
	settings: ClientSettings;
	meta: ClientMeta | null;
	connectionStatus: ConnectionStatus;
	connectionMessage: string | null;
	sessions: Record<string, AuthSessionFixture>;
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

export interface TestHostOptions {
	snapshot: AppCoreTestSnapshot;
	fetchImpl?: typeof fetch;
	onEnsureReady?: (source: string) => void | Promise<void>;
	onLogin?: (source: string) => void;
	onLogout?: (source: string) => void | Promise<void>;
	/** Replaces the snapshot-backed test auth entry. */
	createAuthEntry?: AppCoreAuthEntryFactory["createEntry"];
	hostConfig?: Partial<AppCoreHostConfig>;
	storageService?: StorageService;
	/** Defaults to the snapshot settings; pass `undefined` to read storage. */
	settingsInitializer?: AppCoreSettingsInitializer;
	apiClient?: AppCoreApiClientFactory;
	localBookmarkSync?: LocalBookmarkSyncClient | null;
	scheduledSync?: ScheduledSyncClient | null;
	captureRequest?: (() => Promise<AppCoreCapturedPage | null>) | undefined;
	tabCapture?: AppCoreTabCaptureClient | null;
	requestOriginPermission?: ((origin: string) => Promise<boolean>) | null;
	webAuthn?: WebAuthnClient;
}

/** A host layer over memory storage, a snapshot-backed fetch, and test auth. */
export function testHostLayer(options: TestHostOptions) {
	const fetchImpl =
		options.fetchImpl ?? createFetchFromSnapshot(options.snapshot);
	const settingsInitializer =
		"settingsInitializer" in options
			? options.settingsInitializer
			: () => options.snapshot.settings;
	const optional = [
		...(options.captureRequest
			? [Layer.succeed(CaptureRequest, options.captureRequest)]
			: []),
		...(options.scheduledSync !== undefined
			? [Layer.succeed(ScheduledSync, options.scheduledSync)]
			: []),
		...(options.tabCapture !== undefined
			? [Layer.succeed(TabCapture, options.tabCapture)]
			: []),
		...(options.requestOriginPermission !== undefined
			? [Layer.succeed(OriginPermission, options.requestOriginPermission)]
			: []),
	];

	return Layer.mergeAll(
		Layer.succeed(HostConfig, { ...testHostConfig, ...options.hostConfig }),
		Layer.succeed(
			Storage,
			options.storageService ?? createMemoryStorageService(),
		),
		Layer.succeed(InstallationLoader, loadInstallationForWeb),
		Layer.succeed(AuthEntryFactory, {
			createEntry:
				options.createAuthEntry ??
				(({ source, settings }) =>
					createTestAuthEntry(options, source, settings.apiBaseUrl)),
		}),
		Layer.succeed(LocalBookmarkSync, options.localBookmarkSync ?? null),
		Layer.succeed(SettingsInitializer, settingsInitializer),
		Layer.succeed(ApiClient, options.apiClient ?? (() => null)),
		httpLayer(fetchImpl),
		Layer.succeed(
			WebAuthn,
			options.webAuthn ?? createWebAuthnClient({ credentials: null }),
		),
		...optional,
	);
}

function createTestAuthEntry(
	options: TestHostOptions,
	source: string,
	baseUrl: string,
) {
	const store = createStorageForTest();
	const environment = createEnvironmentForTest({
		router: createRouterForTest({
			onNavigate: () => options.onLogin?.(source),
		}),
		persistentStorage: {
			...store,
			async get() {
				await options.onEnsureReady?.(source);
				const value = authSnapshotForSession(options.snapshot.sessions[source]);
				return (
					value &&
					JSON.stringify({
						version: 1,
						storedAt: Temporal.Now.instant().epochMilliseconds,
						value,
					})
				);
			},
			async remove(key) {
				await options.onLogout?.(source);
				await store.remove(key);
			},
		},
	});
	return createAmagiAuthClientEntry({
		baseUrl,
		oidcSource: source,
		loadInstallation: loadInstallationForWeb,
		instanceStorage: createMemoryStorageService().local,
		clientApp: ClientApp.Dashboard,
		httpService: {
			request: async () => new Response(null, { status: 500 }),
		},
		defaultPostAuthRedirectUri: `https://example.test/post-auth/${source}`,
		environment,
	});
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
	session: AuthSessionFixture | undefined,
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
