import { render } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createMemoryHistory } from "@tanstack/solid-router";
import { onTestFinished, vi } from "vitest";
import { AppCore } from "../AppCore";
import type {
	AppCoreApi,
	AppCoreAuditEventView,
	AppCoreSyncConflictView,
	SpokeDetailView,
} from "../api-client";
import { createAppContainer } from "../app";
import type { AppCoreHostConfig } from "../app/host";
import type { WebAuthnClient } from "../auth";
import type { AppCoreCapturedPage, AppCoreTabCaptureClient } from "../capture";
import type { ClientMeta } from "../server-connection";
import { ConnectionStatus } from "../server-connection";
import { type ClientPreferences, defaultClientSettings } from "../settings";
import {
	createMemoryStorageArea,
	createStorageService,
	type StorageArea,
	type StorageService,
} from "../storage";
import type { LocalBookmarkSyncClient, ScheduledSyncClient } from "../sync";
import { libraryNodes } from "./bookmark.fixture";
import { createTestSnapshot, testHostLayer } from "./host.fixture";
import { createFixtureResourceGrant } from "./resource-grant.fixture";

export const testLibrary = {
	id: "library",
	kind: "normal" as const,
	name: "Daily library",
	currentRevisionClock: 15,
	createdAt: "2026-01-01T00:00:00Z",
	updatedAt: "2026-01-01T00:00:00Z",
};

export const testSpoke: SpokeDetailView = {
	id: "device-1",
	spokeName: "MacBook Pro",
	spokeType: "desktop",
	platform: "macos",
	trustLevel: "standard",
	lastSeenAt: "2026-12-01T00:10:00Z",
	createdAt: "2026-11-30T10:00:00Z",
	clientApp: "amagi-extension",
	syncPeers: [
		{
			displayName: "Work bookmarks",
			metadata: {
				declaredBrowser: null,
				profileLabel: null,
				deviceLabel: null,
				notes: null,
			},
			id: "client-1",
			spokeId: "device-1",
			browserFamily: "chrome",
			hostProfileName: "Work",
			localStoreKey: "browser-bookmarks",

			capabilities: { canReadBookmarks: true, canWriteBookmarks: true },
			lastSeenAt: null,
			matchedProfiles: [
				{
					id: "profile-1",
					name: "Desktop browsers",
					enabled: true,
					isSelectedDefault: true,
				},
			],
			cursors: [
				{
					peerId: "client-1",
					libraryId: "library",
					libraryName: "Daily library",
					lastAppliedClock: 12,
					libraryHeadClock: 15,
					lastSyncAt: "2026-12-01T00:09:00Z",
				},
			],
			openConflictCount: 2,
		},
	],
};

export const openConflict: AppCoreSyncConflictView = {
	id: "conflict-1",
	peerId: "client-1",
	browserFamily: "chrome",
	peerName: "MacBook Pro",
	libraryId: "library",
	libraryName: "Daily library",
	conflictType: "projection_violation",
	state: "open",
	summary: "Local mutation targets a read-only node.",
	details: { reason: "node_readonly" },
	createdAt: "2026-12-01T00:10:00Z",
	resolvedAt: null,
	resolvedBy: null,
	resolution: null,
	resolutionNote: null,
	executedAction: null,
};

export const rebuildEvent: AppCoreAuditEventView = {
	id: "event-1",
	eventType: "sync.mapping.rebuild",
	userId: "user-1",
	spokeId: "device-1",
	resolvedNameSnapshot: "MacBook Pro",
	peerId: "client-1",
	browserFamily: "chrome",
	libraryId: "library",
	libraryName: "Daily library",
	payload: { createdMappings: 3 },
	createdAt: "2026-12-01T02:00:00Z",
};

/** What a surface leaves when the browser closes it, which runs no cleanup. */
export async function leftIn(area: StorageArea) {
	const copy = createMemoryStorageArea();
	for (const key of await area.keys()) {
		await copy.setRaw(key, (await area.getRaw(key)) ?? "");
	}
	return copy;
}

/** The whole app on a memory history, signed in, over a stub API client. */
export async function renderApp(options: {
	/** Goes on top of the pages `viewSession` still has. Needed without them. */
	path?: string;
	client?: Partial<
		Omit<AppCoreApi, "listLibraries" | "getLibraryTree" | "updateLibrary"> &
			import("../api-client").LibraryOperations<
				import("../api-client").Library
			> & { listLibraries(): Promise<import("../api-client").Library[]> }
	>;
	localBookmarkSync?: LocalBookmarkSyncClient;
	scheduledSync?: ScheduledSyncClient;
	captureRequest?: (() => Promise<AppCoreCapturedPage | null>) | undefined;
	tabCapture?: AppCoreTabCaptureClient;
	webAuthn?: WebAuthnClient;
	hostConfig?: Partial<AppCoreHostConfig>;
	meta?: Partial<ClientMeta>;
	storageService?: StorageService;
	preferences?: Partial<ClientPreferences>;
	/** Makes the host one that resumes, with what it finds here. */
	viewSession?: StorageArea;
}) {
	const diagnostics = vi.spyOn(console, "warn").mockImplementation(() => {});
	const errors = vi.spyOn(console, "error").mockImplementation(() => {});
	const container = createAppContainer(
		testHostLayer({
			snapshot: createTestSnapshot({
				settings: {
					...defaultClientSettings("http://127.0.0.1:7800"),
					enabledAuthSources: ["default"],
					selectedAuthSource: "default",
					...options.preferences,
				},
				connectionStatus: ConnectionStatus.Reachable,
				meta: {
					service: "amagi",
					defaultOidcSource: "default",
					oidcSources: [
						{
							source: "default",
							displayName: "Default Tenant",
							type: "oidc-token-set",
							loginPath: "/api/v1/auth/start/default",
							configProjectionPath: "/api/v1/auth/projection/default",
						},
					],
					...options.meta,
				},
				sessions: {
					default: {
						source: "default",
						displayName: "Default Tenant",
						subject: "user-1",
						authorizationHeader: "Bearer token-1",
						syncSettled: true,
						syncInFlight: false,
						loginInFlight: false,
						lastSyncError: null,
					},
				},
			}),
			localBookmarkSync: options.localBookmarkSync,
			scheduledSync: options.scheduledSync,
			tabCapture: options.tabCapture,
			captureRequest: options.captureRequest,
			webAuthn: options.webAuthn,
			hostConfig: {
				resumesViewSession: !!options.viewSession,
				...options.hostConfig,
			},
			storageService: options.viewSession
				? createStorageService({
						realm: createMemoryStorageArea(),
						local: options.storageService?.local ?? null,
						session: { area: options.viewSession, shared: true },
					})
				: options.storageService,
			apiClient: () =>
				({
					listLibraries: async () => [testLibrary],
					getLibraryTree: async () => ({
						library: testLibrary,
						nodes: libraryNodes,
					}),
					listSyncProfiles: async () => [],
					listSpokes: async () => [],
					updatePeer: async () => {},
					listSyncPeers: async () => [],
					syncPlans: { listSyncBindings: async () => ({ bindings: [] }) },
					listConflicts: async () => [],
					listSyncPreviews: async () => [],
					listAuditEvents: async () => [],
					getVaultConfig: async () => ({
						origin: "http://localhost:4174",
						rpId: "localhost",
						rpName: "Amagi",
						callerOriginAllowed: true,
						unlockTtlSeconds: 900,
					}),
					listVaultLibraries: async () => [],
					listWebAuthnCredentials: async () => [],
					getTotpStatus: async () => ({
						enabled: false,
						createdAt: null,
						lastUsedAt: null,
						recoveryCodesRemaining: 0,
						recoveryCodesTotal: 0,
					}),
					listLibraryDuplicates: async (libraryId) => ({
						libraryId,
						totalGroups: 0,
						totalDuplicateNodes: 0,
						groups: [],
					}),
					searchBookmarks: async () => ({
						items: [],
						totalCount: 0,
						nextCursor: null,
					}),
					issueResourceGrant: async () => createFixtureResourceGrant(),
					lookupNodesByUrl: async ({ url }) => ({
						normalizedUrl: url,
						matches: [],
					}),
					vaultLibraries: options.client,
					...options.client,
				}) as AppCoreApi,
		}),
	);
	const services = await container.ready;
	await services.auth.whenAuthenticatedReady();
	const history = createMemoryHistory({
		initialEntries: [
			...(await services.viewSession.open()),
			...(options.path === undefined ? [] : [options.path]),
		],
	});
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: 15_000 } },
	});
	const view = render(() => (
		<QueryClientProvider client={queryClient}>
			<AppCore history={history} services={services} />
		</QueryClientProvider>
	));
	onTestFinished(async () => {
		view.unmount();
		queryClient.clear();
		await container[Symbol.asyncDispose]();
		diagnostics.mockRestore();
		errors.mockRestore();
	});
	return {
		history,
		queryClient,
		/** Solid's development diagnostics, which must stay empty. */
		solidDiagnostics: () =>
			[...diagnostics.mock.calls, ...errors.mock.calls]
				.map((call) => call.map(String).join(" "))
				.filter((message) => /STRICT_READ|\[[A-Z_]{6,}\]/.test(message)),
	};
}
