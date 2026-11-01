import type { AmagiAuthClient } from "@ethaxon/amagi-app-core/auth/client";
import { loadInstallationForWeb } from "@ethaxon/amagi-app-core/installation";
import { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "@ethaxon/amagi-app-core/settings";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { describe, expect, it, vi } from "vitest";
import { TAKE_CAPTURE } from "../../capture/menu-click";
import type {
	ExtensionPageApiLive,
	ExtensionPageApiTrait,
} from "../../pages/browser-api";
import type { ExtensionOriginPermissionLive } from "../../permissions/origin";
import { createTestSyncMessageHandler } from "../../sync/__tests__/message-handler.fixture";
import { SyncMessageType } from "../../sync/messages";
import { requestLocalSync, requestLocalSyncStatus } from "../../sync/requests";
import type {
	BackgroundExtensionApiTrait,
	BackgroundMessageListener,
	backgroundBrowserLayer,
} from "../browser-api";
import {
	BackgroundLive,
	createBackgroundEventHandlers,
} from "../event-handlers";
import { registerBackgroundListeners } from "../register-listeners";

describe("extension background request helpers", () => {
	it("returns a typed error state when status response is missing", async () => {
		await expect(
			requestLocalSyncStatus({
				runtime: {
					async sendMessage() {
						return undefined;
					},
				},
			}),
		).resolves.toEqual({
			status: "error",
			message: "extension background worker did not return a status response.",
		});
	});

	it("rejects when a binding or plan response is missing", async () => {
		await expect(
			requestLocalSync<typeof SyncMessageType.ListBindings>(
				{
					runtime: {
						async sendMessage() {
							return undefined;
						},
					},
				},
				{ type: SyncMessageType.ListBindings, options: {} },
			),
		).rejects.toThrow(
			"extension background worker did not return a sync response.",
		);
	});

	it("requires a token-set session before sync", async () => {
		const syncHandler = createTestSyncMessageHandler({
			loadInstallation: loadInstallationForWeb,
			browser: {
				storage: {
					local: {
						async get() {
							return {
								[APP_CORE_CLIENT_SETTINGS_STORAGE_KEY]: {
									apiBaseUrl: "http://127.0.0.1:7800",
									enabledAuthSources: ["default"],
									selectedAuthSource: "default",
									logLevel: "info",
								},
							};
						},
						async set() {},
					},
				},
			} as Parameters<typeof createTestSyncMessageHandler>[0]["browser"],
		});

		await expect(
			syncHandler.handleMessage({
				type: SyncMessageType.ListBindings,
				options: {},
			}),
		).resolves.toEqual({
			status: "error",
			code: "unauthenticated",
			message:
				"Log in from the popup or options page before running manual sync.",
		});
	});

	it("reports missing bookmark support before contacting the sync API", async () => {
		const syncHandler = createTestSyncMessageHandler({
			loadInstallation: loadInstallationForWeb,
			browser: {
				storage: {
					local: {
						async get() {
							return {
								[APP_CORE_CLIENT_SETTINGS_STORAGE_KEY]: {
									apiBaseUrl: "http://127.0.0.1:7800",
									enabledAuthSources: ["default"],
									selectedAuthSource: "default",
									logLevel: "info",
								},
							};
						},
						async set() {},
					},
				},
			} as Parameters<typeof createTestSyncMessageHandler>[0]["browser"],
			createAuthClient: () =>
				({
					ensureBoundAuthorizationHeader: async () => "Bearer test",
					[Symbol.dispose]() {},
				}) as unknown as AmagiAuthClient,
		});
		await expect(
			syncHandler.handleMessage({
				type: SyncMessageType.ListBindings,
				options: {},
			}),
		).resolves.toMatchObject({
			status: "error",
			message: "browser bookmarks API is unavailable for local bookmark sync.",
		});
	});

	it("maps no included library to a Dashboard creation CTA", async () => {
		const originalFetch = globalThis.fetch;
		let requestCount = 0;
		globalThis.fetch = (async (_input: URL | RequestInfo) => {
			requestCount += 1;
			if (requestCount === 1) {
				return new Response(
					JSON.stringify({
						spoke: {
							id: "device-1",
							clientApp: "amagi-extension",
							spokeName: "Amagi",
							spokeType: "desktop",
							platform: "test",
							trustLevel: "trusted",
							lastSeenAt: null,
						},
						peer: {
							id: "client-1",
							spokeId: "device-1",
							browserFamily: "chrome",
							hostProfileName: "Default",
							localStoreKey: "browser-bookmarks",
							installationId: "ext-1",
							capabilities: {},
							lastSeenAt: null,
						},
						defaultProfile: {
							id: "profile-1",
							name: "Default Manual Sync",
							mode: "manual",
							scheduleIntervalMinutes: null,
							defaultDirection: "bidirectional",
							conflictPolicy: "manual",
							enabled: true,
							rules: [],
						},
					}),
					{ status: 201 },
				);
			}
			return new Response(
				JSON.stringify({
					peer: {
						id: "client-1",
						spokeId: "device-1",
						browserFamily: "chrome",
						hostProfileName: "Default",
						localStoreKey: "browser-bookmarks",
						installationId: "ext-1",
						capabilities: {},
						lastSeenAt: null,
					},
					selectedProfile: {
						id: "profile-1",
						name: "Default Manual Sync",
						mode: "manual",
						scheduleIntervalMinutes: null,
						defaultDirection: "bidirectional",
						conflictPolicy: "manual",
						enabled: true,
						rules: [],
					},

					libraries: [],

					serverTime: "2026-05-05T00:00:00Z",
				}),
				{ status: 200 },
			);
		}) as typeof fetch;

		try {
			const fakeAuthClient = {
				baseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
				paths: {
					loginPath: "/login",
					refreshPath: "/refresh",
					metadataRedeemPath: "/metadata",
					userInfoPath: "/userinfo",
					callbackPath: "/callback",
				},
				authResource: {
					async whenValue() {
						return { metadata: { principal: { subject: "user-1" } } };
					},
				},
				async ensureBoundAuthorizationHeader() {
					return "Bearer fake-token";
				},
				authorizeUrl() {
					return "http://127.0.0.1:7800/login";
				},
				login() {
					return "http://127.0.0.1:7800/login";
				},
				[Symbol.dispose]() {},
				async logout() {},
				async loadBoundUserInfo() {
					return {
						source: "default",
						userInfo: {},
						principalResolution: null,
					};
				},
			} as unknown as AmagiAuthClient;
			const bucket: Record<string, unknown> = {
				[APP_CORE_CLIENT_SETTINGS_STORAGE_KEY]: {
					apiBaseUrl: "http://127.0.0.1:7800",
					enabledAuthSources: ["default"],
					selectedAuthSource: "default",
					logLevel: "info",
				},
			};
			const syncHandler = createTestSyncMessageHandler({
				loadInstallation: loadInstallationForWeb,
				browser: {
					storage: {
						local: {
							async get(key?: string | string[]) {
								if (typeof key === "string") {
									return { [key]: bucket[key] };
								}
								if (Array.isArray(key)) {
									return Object.fromEntries(
										key.map((item) => [item, bucket[item]]),
									);
								}
								return bucket;
							},
							async set(items: Record<string, unknown>) {
								Object.assign(bucket, items);
							},
						},
					},
					bookmarks: {
						async getTree() {
							return [];
						},
						async create() {
							return { id: "created" };
						},
						async update() {
							return { id: "updated" };
						},
						async move() {
							return { id: "moved" };
						},
						async remove() {},
					},
					runtime: {
						getManifest() {
							return { manifest_version: 3 };
						},
					},
					chrome: {},
				} as Parameters<typeof createTestSyncMessageHandler>[0]["browser"],
				createAuthClient() {
					return fakeAuthClient;
				},
			});

			await expect(
				syncHandler.handleMessage({
					type: SyncMessageType.RebuildMappings,
					dryRun: true,
				}),
			).resolves.toEqual({
				status: "error",
				code: "no_included_library",
				message:
					"Create a normal library included by the profile before rebuilding mappings.",
			});
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("reuses a cached AmagiAuthClient per (apiBaseUrl, authSource) and disposes on config change", async () => {
		let apiBaseUrl = "http://127.0.0.1:7800";
		let selectedAuthSource = "default";
		const disposed: string[] = [];
		const createAuthClient = vi.fn(
			(
				_browser: unknown,
				config: { apiBaseUrl: string; selectedAuthSource: string | null },
			) => {
				const tag = `${config.apiBaseUrl}|${config.selectedAuthSource}`;
				return {
					ensureBoundAuthorizationHeader: async () => "Bearer cached-token",
					invalidateSession: async () => {},
					[Symbol.dispose]() {
						disposed.push(tag);
					},
				} as unknown as AmagiAuthClient;
			},
		);
		const syncHandler = createTestSyncMessageHandler({
			loadInstallation: loadInstallationForWeb,
			browser: {
				storage: {
					local: {
						async get() {
							return {
								[APP_CORE_CLIENT_SETTINGS_STORAGE_KEY]: {
									apiBaseUrl,
									enabledAuthSources: [selectedAuthSource],
									selectedAuthSource,
									logLevel: "info",
								},
							};
						},
						async set() {},
					},
				},
			} as Parameters<typeof createTestSyncMessageHandler>[0]["browser"],
			createAuthClient,
		});

		await syncHandler.handleMessage({
			type: SyncMessageType.ListBindings,
			options: {},
		});
		await syncHandler.handleMessage({
			type: SyncMessageType.ListBindings,
			options: {},
		});
		expect(createAuthClient).toHaveBeenCalledTimes(1);
		expect(disposed).toEqual([]);

		selectedAuthSource = "work";
		await syncHandler.handleMessage({
			type: SyncMessageType.ListBindings,
			options: {},
		});
		expect(createAuthClient).toHaveBeenCalledTimes(2);
		expect(disposed).toEqual(["http://127.0.0.1:7800/|default"]);

		apiBaseUrl = "http://127.0.0.1:7801";
		await syncHandler.handleMessage({
			type: SyncMessageType.ListBindings,
			options: {},
		});
		expect(createAuthClient).toHaveBeenCalledTimes(3);
		expect(disposed).toEqual([
			"http://127.0.0.1:7800/|default",
			"http://127.0.0.1:7800/|work",
		]);

		syncHandler[Symbol.dispose]();
		expect(disposed).toEqual([
			"http://127.0.0.1:7800/|default",
			"http://127.0.0.1:7800/|work",
			"http://127.0.0.1:7801/|work",
		]);
	});
});

function backgroundBrowser() {
	const listeners: Record<string, (...args: never[]) => unknown> = {};
	const capture =
		(name: string) =>
		(handler: (...args: never[]) => unknown): void => {
			listeners[name] = handler;
		};
	const stored: Record<string, unknown> = {};
	const browserApi = {
		bookmarks: {
			getTree: async () => [],
			create: async () => ({ id: "created" }),
			update: async (id) => ({ id }),
			move: async (id) => ({ id }),
		},
		storage: {
			local: {
				get: async () => ({ ...stored }),
				set: async (items: Record<string, unknown>) => {
					Object.assign(stored, items);
				},
			},
			onChanged: { addListener: capture("storage.onChanged") },
		},
		runtime: {
			getURL: (path) => `chrome-extension://amagi${path}`,
			onMessage: { addListener: capture("runtime.onMessage") },
			onInstalled: { addListener: capture("runtime.onInstalled") },
		},
		alarms: {
			create: vi.fn(),
			get: async () => undefined,
			clear: async () => true,
			onAlarm: { addListener: capture("alarms.onAlarm") },
		},
		contextMenus: {
			create: vi.fn(),
			removeAll: async () => {},
			onClicked: { addListener: capture("contextMenus.onClicked") },
		},
	} satisfies BackgroundExtensionApiTrait;
	return { listeners, browserApi, stored };
}

describe("background event registration", () => {
	it("registers every listener synchronously before awaiting polyfills and dispatches messages once ready", async () => {
		const { listeners, browserApi } = backgroundBrowser();
		let releasePolyfills!: () => void;
		const polyfillsGate = new Promise<void>((resolve) => {
			releasePolyfills = resolve;
		});
		const preparePolyfills = vi.fn(() => polyfillsGate);

		const { ready } = registerBackgroundListeners({
			browser: browserApi,
			preparePolyfills,
		});

		// All five MV3 wakeup listeners register synchronously on turn 1 before
		// polyfills settle.
		expect(Object.keys(listeners).sort()).toEqual([
			"alarms.onAlarm",
			"contextMenus.onClicked",
			"runtime.onInstalled",
			"runtime.onMessage",
			"storage.onChanged",
		]);
		expect(preparePolyfills).toHaveBeenCalledOnce();

		const responsePromise = new Promise((resolve) => {
			expect(
				(listeners["runtime.onMessage"] as BackgroundMessageListener)(
					{ type: SyncMessageType.GetLocalSyncStatus },
					{},
					resolve,
				),
			).toBe(true);
		});

		releasePolyfills();
		await using _handlers = await ready;
		await expect(responsePromise).resolves.toEqual({
			status: "idle",
			message: expect.any(String),
		});
	});

	it("hands off one request in worker memory without writing to local storage", async () => {
		const { browserApi, stored } = backgroundBrowser();
		const page = { url: "https://private.example/", title: "Temporary" };
		const request = { type: TAKE_CAPTURE };
		{
			await using worker = await createBackgroundEventHandlers(browserApi);
			const writing = worker.contextMenu.handleCapture({
				page,
				popupOpened: Promise.resolve(true),
			});
			await expect(worker.handleMessage(request)).resolves.toEqual(page);
			await writing;
			await expect(worker.handleMessage(request)).resolves.toBeNull();
			await worker.contextMenu.handleCapture({
				page,
				popupOpened: Promise.resolve(true),
			});
			expect(stored).toEqual({});
		}
		// Recreating the Effect graph leaves the worker's JavaScript realm alive.
		await using rebuilt = await createBackgroundEventHandlers(browserApi);
		await expect(rebuilt.handleMessage(request)).resolves.toEqual(page);
		await expect(rebuilt.handleMessage(request)).resolves.toBeNull();
	});

	it("keeps foreground UI and background browser realms statically disjoint", () => {
		const checkRealmIsolation = (
			uiLayer: typeof ExtensionPageApiLive,
			backgroundLayer: ReturnType<typeof backgroundBrowserLayer>,
			originPermissionLayer: typeof ExtensionOriginPermissionLive,
			foregroundApi: ExtensionPageApiTrait,
			backgroundApi: BackgroundExtensionApiTrait,
		) => {
			// Background services require BackgroundExtensionApi, not ExtensionPageApi.
			const badBackground = BackgroundLive.pipe(Layer.provide(uiLayer));
			// @ts-expect-error ExtensionPageApiLive cannot satisfy BackgroundExtensionApi
			ManagedRuntime.make(badBackground);

			// UI adapters require ExtensionPageApi, not BackgroundExtensionApi.
			const badUi = originPermissionLayer.pipe(Layer.provide(backgroundLayer));
			// @ts-expect-error backgroundBrowserLayer cannot satisfy ExtensionPageApi
			ManagedRuntime.make(badUi);

			// Background-only APIs are absent from the UI browser type.
			// @ts-expect-error alarms is background-only
			void foregroundApi.alarms;
			// @ts-expect-error contextMenus is background-only
			void foregroundApi.contextMenus;
			// @ts-expect-error runtime.onMessage is background-only
			void foregroundApi.runtime.onMessage;

			// UI-only APIs are absent from the background browser type.
			// @ts-expect-error permissions is foreground-only
			void backgroundApi.permissions;
			// @ts-expect-error windows is foreground-only
			void backgroundApi.windows;
			// @ts-expect-error runtime.sendMessage is foreground-only
			void backgroundApi.runtime.sendMessage;
		};

		expect(typeof checkRealmIsolation).toBe("function");
	});
});
