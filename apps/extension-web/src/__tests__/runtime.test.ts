import type { AmagiAuthClient } from "@ethaxon/amagi-app-core/infra/auth/client";
import { describe, expect, it } from "vitest";

import { ExtensionMessageType } from "../extension/messaging";
import {
	createBackgroundRuntime,
	loadExtensionAuthState,
	requestExtensionStatus,
	requestManualSync,
} from "../extension/runtime";

describe("extension runtime request helpers", () => {
	it("returns a typed error state when status response is missing", async () => {
		await expect(
			requestExtensionStatus({
				runtime: {
					async sendMessage() {
						return undefined;
					},
				},
			}),
		).resolves.toEqual({
			status: "error",
			message: "extension background runtime did not return a status response.",
			previewSummary: null,
		});
	});

	it("returns a typed error state when manual sync response is missing", async () => {
		await expect(
			requestManualSync(
				{
					runtime: {
						async sendMessage() {
							return undefined;
						},
					},
				},
				{ type: ExtensionMessageType.Preview },
			),
		).resolves.toEqual({
			status: "error",
			message:
				"extension background runtime did not return a manual sync response.",
			previewSummary: null,
		});
	});

	it("requires a token-set session before sync", async () => {
		const runtime = createBackgroundRuntime({
			browser: {
				storage: {
					local: {
						async get() {
							return {
								"amagi.extension.config": {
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
			} as Parameters<typeof createBackgroundRuntime>[0]["browser"],
		});

		await expect(
			runtime.handleMessage({ type: ExtensionMessageType.Preview }),
		).resolves.toEqual({
			status: "error",
			message:
				"Log in from the popup or options page before running manual sync.",
			previewSummary: null,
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
		}) as typeof fetch;

		try {
			const fakeAuthClient: AmagiAuthClient = {
				baseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
				paths: {
					loginPath: "/login",
					refreshPath: "/refresh",
					metadataRedeemPath: "/metadata",
					userInfoPath: "/userinfo",
					callbackPath: "/callback",
				},
				async ensureReady() {
					return { metadata: { principal: { subject: "user-1" } } } as Awaited<
						ReturnType<AmagiAuthClient["ensureReady"]>
					>;
				},
				authSnapshot() {
					return {
						metadata: { principal: { subject: "user-1" } },
					} as ReturnType<AmagiAuthClient["authSnapshot"]>;
				},
				authorizationHeader() {
					return "Bearer fake-token";
				},
				isAuthenticated() {
					return true;
				},
				createLoginUrl() {
					return "http://127.0.0.1:7800/login";
				},
				login() {
					return "http://127.0.0.1:7800/login";
				},
				async logout() {},
				async loadBoundUserInfo() {
					return {
						source: "default",
						userInfo: {},
						principalResolution: null,
					};
				},
			};
			const bucket: Record<string, unknown> = {
				"amagi.extension.config": {
					apiBaseUrl: "http://127.0.0.1:7800",
					enabledAuthSources: ["default"],
					selectedAuthSource: "default",
					logLevel: "info",
				},
			};
			const runtime = createBackgroundRuntime({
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
				} as Parameters<typeof createBackgroundRuntime>[0]["browser"],
				createAuthClient() {
					return fakeAuthClient;
				},
			});

			await expect(
				runtime.handleMessage({ type: ExtensionMessageType.Preview }),
			).resolves.toEqual({
				status: "error",
				message:
					"No normal library is available for manual sync. Open Dashboard, create a normal demo library, then run Preview Manual Sync again.",
				previewSummary: null,
			});
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("reports unauthenticated auth state when no token-set session exists", async () => {
		await expect(
			loadExtensionAuthState({
				storage: {
					local: {
						async get() {
							return {
								"amagi.extension.config": {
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
				runtime: {
					getURL(path: string) {
						return `chrome-extension://test/${path}`;
					},
				},
			}),
		).resolves.toEqual({
			status: "unauthenticated",
			message:
				"No token-set session is active. Log in from this extension to enable manual sync.",
			displayName: null,
			subject: null,
		});
	});
});
