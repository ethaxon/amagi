import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browser } from "wxt/browser";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { ExtensionMessageType } from "../../src/extension/messaging";
import {
	createBackgroundRuntime,
	loadBrowserExtensionConfig,
	loadExtensionAuthState,
	requestManualSync,
	saveBrowserExtensionConfig,
} from "../../src/extension/runtime";
import { defaultExtensionConfig } from "../../src/extension/state";

describe("WXT extension runtime", () => {
	beforeEach(() => {
		fakeBrowser.reset();
		vi.restoreAllMocks();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("round-trips config through fake browser storage", async () => {
		const config = {
			apiBaseUrl: "http://localhost:7800",
			oidcSource: "default",
			devBearerToken: "dev-token",
		};

		await saveBrowserExtensionConfig(browser, config);

		await expect(loadBrowserExtensionConfig(browser)).resolves.toEqual(config);
	});

	it("rejects invalid options config before saving", async () => {
		await expect(
			saveBrowserExtensionConfig(browser, {
				apiBaseUrl: "http://example.com:7800",
				oidcSource: "default",
				devBearerToken: "",
			}),
		).rejects.toThrow(
			"API Base URL must use https://, http://localhost, or http://127.0.0.1.",
		);

		await expect(
			saveBrowserExtensionConfig(browser, {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: " ",
				devBearerToken: "",
			}),
		).rejects.toThrow("OIDC Source is required.");
		await expect(loadBrowserExtensionConfig(browser)).resolves.toEqual(
			defaultExtensionConfig,
		);
	});

	it("restores unauthenticated auth state without a token-set session", async () => {
		await saveBrowserExtensionConfig(browser, defaultExtensionConfig);

		await expect(loadExtensionAuthState(browser)).resolves.toMatchObject({
			status: "unauthenticated",
			displayName: null,
			subject: null,
			usesDevBearerFallback: false,
		});
	});

	it("dispatches Preview and Apply messages through browser.runtime", async () => {
		registerBackgroundRuntime();
		await saveBrowserExtensionConfig(browser, defaultExtensionConfig);

		await expect(
			requestManualSync(browser, { type: ExtensionMessageType.Preview }),
		).resolves.toMatchObject({
			status: "error",
			message:
				"Log in from the popup or options page before running manual sync, or set the advanced dev bearer fallback.",
			previewSummary: null,
		});
		await expect(
			requestManualSync(browser, { type: ExtensionMessageType.Apply }),
		).resolves.toMatchObject({
			status: "error",
			message:
				"Log in from the popup or options page before running manual sync, or set the advanced dev bearer fallback.",
			previewSummary: null,
		});
	});

	it("previews manual sync successfully and stores an awaiting-confirmation status", async () => {
		registerBackgroundRuntime();
		await saveBrowserExtensionConfig(browser, {
			...defaultExtensionConfig,
			devBearerToken: "dev-token",
		});
		const requestPaths = stubSuccessfulManualSyncFetch();
		mockBookmarkTree();

		await expect(
			requestManualSync(browser, { type: ExtensionMessageType.Preview }),
		).resolves.toMatchObject({
			status: "awaiting-confirmation",
			libraryId: "library-1",
			newClock: null,
			preview: {
				previewId: "preview-1",
				summary: {
					serverToLocal: 0,
					localToServerAccepted: 1,
					conflicts: 0,
				},
			},
		});
		expect(requestPaths).toEqual([
			"/api/v1/sync/clients/register",
			"/api/v1/sync/session/start",
			"/api/v1/sync/feed",
			"/api/v1/sync/preview",
		]);
		await expect(
			browser.runtime.sendMessage({ type: ExtensionMessageType.Status }),
		).resolves.toMatchObject({
			status: "awaiting-confirmation",
			message: "preview stored and awaiting explicit apply confirmation",
			previewSummary: {
				serverToLocal: 0,
				localToServerAccepted: 1,
				conflicts: 0,
			},
		});
	});

	it("applies manual sync successfully through the background runtime", async () => {
		registerBackgroundRuntime();
		await saveBrowserExtensionConfig(browser, {
			...defaultExtensionConfig,
			devBearerToken: "dev-token",
		});
		const requestPaths = stubSuccessfulManualSyncFetch();
		mockBookmarkTree();

		await expect(
			requestManualSync(browser, { type: ExtensionMessageType.Apply }),
		).resolves.toMatchObject({
			status: "synced",
			libraryId: "library-1",
			newClock: 2,
		});
		expect(requestPaths).toEqual([
			"/api/v1/sync/clients/register",
			"/api/v1/sync/session/start",
			"/api/v1/sync/feed",
			"/api/v1/sync/preview",
			"/api/v1/sync/apply",
			"/api/v1/sync/cursors/ack",
		]);
		await expect(
			browser.runtime.sendMessage({ type: ExtensionMessageType.Status }),
		).resolves.toMatchObject({
			status: "synced",
			message: "manual sync completed successfully",
			previewSummary: null,
		});
	});

	it("keeps the background async message channel open for status responses", async () => {
		registerBackgroundRuntime();

		await expect(
			browser.runtime.sendMessage({ type: ExtensionMessageType.Status }),
		).resolves.toEqual({
			status: "idle",
			message: "manual sync is idle",
			previewSummary: null,
		});
	});

	it("maps manual_sync_no_included_library to the extension Dashboard CTA", async () => {
		registerBackgroundRuntime();
		await saveBrowserExtensionConfig(browser, {
			...defaultExtensionConfig,
			devBearerToken: "dev-token",
		});

		let requestCount = 0;
		vi.stubGlobal("fetch", async () => {
			requestCount += 1;
			if (requestCount === 1) {
				return new Response(
					JSON.stringify({
						device: {
							id: "device-1",
							deviceName: "Amagi WebExtension",
							deviceType: "desktop",
							platform: "test",
							trustLevel: "trusted",
							lastSeenAt: null,
						},
						browserClient: {
							id: "client-1",
							deviceId: "device-1",
							browserFamily: "chrome",
							browserProfileName: "Default",
							extensionInstanceId: "ext-1",
							capabilities: {},
							lastSeenAt: null,
						},
						defaultProfile: {
							id: "profile-1",
							name: "Default Manual Sync",
							mode: "manual",
							defaultDirection: "bidirectional",
							conflictPolicy: "manual",
							enabled: true,
							rules: [],
						},
						cursorSummaries: [],
					}),
					{ status: 201 },
				);
			}
			return new Response(
				JSON.stringify({
					browserClient: {
						id: "client-1",
						deviceId: "device-1",
						browserFamily: "chrome",
						browserProfileName: "Default",
						extensionInstanceId: "ext-1",
						capabilities: {},
						lastSeenAt: null,
					},
					selectedProfile: {
						id: "profile-1",
						name: "Default Manual Sync",
						mode: "manual",
						defaultDirection: "bidirectional",
						conflictPolicy: "manual",
						enabled: true,
						rules: [],
					},
					availableProfiles: [],
					libraries: [],
					cursors: [],
					serverTime: "2026-05-05T00:00:00Z",
				}),
				{ status: 200 },
			);
		});

		await expect(
			requestManualSync(browser, { type: ExtensionMessageType.Preview }),
		).resolves.toEqual({
			status: "error",
			message:
				"No normal library is available for manual sync. Open Dashboard, create a normal demo library, then run Preview Manual Sync again.",
			previewSummary: null,
		});
	});

	it("maps API and adapter errors to extension view states", async () => {
		registerBackgroundRuntime();
		await saveBrowserExtensionConfig(browser, {
			...defaultExtensionConfig,
			devBearerToken: "dev-token",
		});
		vi.stubGlobal(
			"fetch",
			async () =>
				new Response(
					JSON.stringify({
						code: "sync_unauthenticated",
						message: "missing account binding",
						source: "token",
					}),
					{ status: 401 },
				),
		);

		await expect(
			requestManualSync(browser, { type: ExtensionMessageType.Preview }),
		).resolves.toMatchObject({
			status: "error",
			message: "sync_unauthenticated: missing account binding",
			previewSummary: null,
		});

		const runtime = createBackgroundRuntime({
			browser: {
				storage: browser.storage,
				runtime: browser.runtime,
			},
		});
		await expect(
			runtime.handleMessage({ type: ExtensionMessageType.Preview }),
		).resolves.toMatchObject({
			status: "error",
			message: "browser bookmarks API is unavailable for manual sync.",
			previewSummary: null,
		});
	});
});

function registerBackgroundRuntime() {
	const runtime = createBackgroundRuntime({ browser });
	browser.runtime.onMessage.addListener((message) =>
		runtime.handleMessage(message),
	);
}

function mockBookmarkTree() {
	vi.spyOn(browser.bookmarks, "getTree").mockResolvedValue([
		{
			id: "0",
			title: "",
			children: [],
		},
	]);
}

function stubSuccessfulManualSyncFetch() {
	const requestPaths: string[] = [];
	vi.stubGlobal("fetch", async (input: URL | RequestInfo) => {
		const url =
			input instanceof URL
				? input
				: typeof input === "string"
					? new URL(input)
					: new URL(input.url);
		requestPaths.push(url.pathname);
		switch (url.pathname) {
			case "/api/v1/sync/clients/register":
				return jsonResponse({
					device: {
						id: "device-1",
						deviceName: "Amagi WebExtension",
						deviceType: "desktop",
						platform: "test",
						trustLevel: "trusted",
						lastSeenAt: null,
					},
					browserClient: browserClientView(),
					defaultProfile: syncProfileView(),
					cursorSummaries: [],
				});
			case "/api/v1/sync/session/start":
				return jsonResponse({
					browserClient: browserClientView(),
					selectedProfile: syncProfileView(),
					availableProfiles: [],
					libraries: [
						{
							id: "library-1",
							name: "Default",
							kind: "normal",
							projection: "include",
							currentRevisionClock: 1,
						},
					],
					cursors: [],
					serverTime: "2026-05-05T00:00:00Z",
				});
			case "/api/v1/sync/feed":
				return jsonResponse({
					browserClientId: "client-1",
					libraryId: "library-1",
					fromClock: 0,
					toClock: 1,
					currentClock: 1,
					serverOps: [],
					nextCursor: null,
				});
			case "/api/v1/sync/preview":
				return jsonResponse({
					previewId: "preview-1",
					expiresAt: "2026-05-05T00:10:00Z",
					summary: {
						serverToLocal: 0,
						localToServerAccepted: 1,
						conflicts: 0,
					},
					serverOps: [],
					acceptedLocalMutations: [],
					conflicts: [],
				});
			case "/api/v1/sync/apply":
				return jsonResponse({
					applied: true,
					newClock: 2,
					serverOpsToApplyLocally: [],
					createdMappings: [],
					conflicts: [],
				});
			case "/api/v1/sync/cursors/ack":
				return jsonResponse({
					cursor: {
						browserClientId: "client-1",
						libraryId: "library-1",
						lastAppliedClock: 2,
						lastAckRevId: null,
						lastSyncAt: null,
					},
				});
			default:
				return new Response(`unhandled ${url.pathname}`, { status: 404 });
		}
	});
	return requestPaths;
}

function jsonResponse(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), { status });
}

function browserClientView() {
	return {
		id: "client-1",
		deviceId: "device-1",
		browserFamily: "chrome",
		browserProfileName: "Default",
		extensionInstanceId: "ext-1",
		capabilities: {},
		lastSeenAt: null,
	};
}

function syncProfileView() {
	return {
		id: "profile-1",
		name: "Default Manual Sync",
		mode: "manual",
		defaultDirection: "bidirectional",
		conflictPolicy: "manual",
		enabled: true,
		rules: [],
	};
}
