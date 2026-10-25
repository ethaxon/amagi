import { LocalBookmarkSync } from "@ethaxon/amagi-app-core/app/ports";
import type { AmagiAuthClient } from "@ethaxon/amagi-app-core/auth/client";
import { loadInstallationForWeb } from "@ethaxon/amagi-app-core/installation";
import { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "@ethaxon/amagi-app-core/settings";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browser } from "wxt/browser";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { resolveWithExtensionPageApi } from "../../src/pages/__tests__/browser-api.fixture";
import { createTestSyncMessageHandler } from "../../src/sync/__tests__/message-handler.fixture";
import { ExtensionLocalBookmarkSyncLive } from "../../src/sync/local-bookmark-client";
import { requestLocalSyncStatus } from "../../src/sync/requests";

async function resetBrowser() {
	fakeBrowser.reset();
	await browser.storage.local.set({
		[APP_CORE_CLIENT_SETTINGS_STORAGE_KEY]: {
			apiBaseUrl: "http://127.0.0.1:7800",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
		},
	});
}

describe("local bookmark sync across WXT messaging, storage and bookmarks", () => {
	beforeEach(async () => {
		await resetBrowser();
		vi.restoreAllMocks();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("runs a sync from link to acknowledgement", async () => {
		registerSyncMessageHandler({ authenticated: true });

		const requests = stubSyncFetch();
		const bar = mockBookmarksBar();
		const client = resolveWithExtensionPageApi(
			LocalBookmarkSync,
			ExtensionLocalBookmarkSyncLive,
			browser,
		);

		await expect(client.listLocalAnchors()).resolves.toMatchObject([
			{ id: "0", rootKind: "root", canWriteChildren: false },
			{ id: "1", rootKind: "toolbar", canWriteChildren: true },
		]);
		const binding = await client.upsertBinding({
			libraryId: "library-1",
			localAnchorExternalId: "1",
			localAnchorKind: "toolbar",
			localAnchorTitle: "Bookmarks bar",
		});
		await expect(client.listBindings()).resolves.toEqual([binding]);
		await expect(client.preview({ binding })).resolves.toMatchObject({
			planId: "plan-1",
			status: "draft",
		});
		await expect(
			client.resolve({
				planId: "plan-1",
				request: {
					itemResolutions: [{ itemId: "entity:1", decision: "keep_remote" }],
					wrapperDecision: null,
					bulkAction: null,
				},
			}),
		).resolves.toMatchObject({ status: "ready" });
		const reviewed = {
			itemResolutions: [
				{
					itemId: "entity:2",
					decision: "custom_edit" as const,
					customTitle: "Edited",
					customUrl: "https://edited.example/",
				},
			],
			wrapperDecision: null,
			bulkAction: {
				kind: "accept_all_suggested" as const,
				conflictKindFilter: null,
			},
			clearResolutions: false,
			resetItemIds: ["entity:1"],
		};
		await client.resolve({ planId: "plan-1", request: reviewed });
		expect(requests.at(-1)?.body).toEqual(reviewed);
		await expect(
			client.applyAndAck({ planId: "plan-1", binding }),
		).resolves.toMatchObject({ baseClock: 45, localAnchorExternalId: "1" });

		expect(bar.map((node) => node.title)).toEqual(["Cloud", "Local"]);
		expect(requests.map((request) => request.call)).toEqual([
			"POST /api/v1/sync/peers/register",
			"POST /api/v1/sync/session/start",
			"PUT /api/v1/sync/bindings",
			"GET /api/v1/sync/bindings",
			"POST /api/v1/sync/preview",
			"POST /api/v1/sync/plans/plan-1/resolve",
			"POST /api/v1/sync/plans/plan-1/resolve",
			"POST /api/v1/sync/plans/plan-1/apply",
			"POST /api/v1/sync/plans/plan-1/ack",
		]);
		expect(requests.at(-1)?.body).toMatchObject({
			appliedClock: 45,
			localCreatedMappings: [
				{ serverNodeId: "node-1", clientExternalId: "900" },
			],
			finalLocalNodes: [
				{ clientExternalId: "900", parentClientExternalId: "1", index: 0 },
				{ clientExternalId: "10", parentClientExternalId: "1", index: 1 },
			],
		});

		await expect(requestLocalSyncStatus(browser)).resolves.toEqual({
			status: "synced",
			message: "sync completed successfully",
		});
		await expect(
			client.deleteBinding({ bindingId: "binding-1" }),
		).resolves.toEqual({ deleted: true, id: "binding-1" });
	});

	it("retries local bookmark writes after the server applied the plan", async () => {
		registerSyncMessageHandler({ authenticated: true });

		stubSyncFetch();
		mockBookmarksBar();
		const client = resolveWithExtensionPageApi(
			LocalBookmarkSync,
			ExtensionLocalBookmarkSyncLive,
			browser,
		);
		const [binding] = await client.listBindings();
		if (!binding) {
			throw new Error("expected a binding");
		}
		await client.preview({ binding });
		vi.spyOn(
			browser.bookmarks as unknown as { create: () => Promise<unknown> },
			"create",
		).mockRejectedValueOnce(new Error("browser refused"));
		const apply = () => client.applyAndAck({ planId: "plan-1", binding });
		await expect(apply()).rejects.toMatchObject({
			code: "local_apply_incomplete",
			message: "browser refused",
		});
		await expect(client.readStatus?.()).resolves.toMatchObject({
			status: "recovery-required",
		});

		await apply();
		await expect(client.readStatus?.()).resolves.toMatchObject({
			status: "synced",
		});
	});

	it("rejects with the server's code, and while signed out", async () => {
		registerSyncMessageHandler({ authenticated: true });

		vi.stubGlobal("fetch", async () =>
			jsonResponse({ code: "unsupported_vault_sync", message: "vault" }, 400),
		);
		mockBookmarksBar();
		await expect(
			resolveWithExtensionPageApi(
				LocalBookmarkSync,
				ExtensionLocalBookmarkSyncLive,
				browser,
			).listBindings(),
		).rejects.toMatchObject({
			code: "unsupported_vault_sync",
			message: "vault",
		});

		await resetBrowser();
		registerSyncMessageHandler();

		await expect(
			resolveWithExtensionPageApi(
				LocalBookmarkSync,
				ExtensionLocalBookmarkSyncLive,
				browser,
			).listBindings(),
		).rejects.toMatchObject({ code: "unauthenticated" });
	});
});

function registerSyncMessageHandler(options?: { authenticated?: boolean }) {
	const syncHandler = createTestSyncMessageHandler({
		loadInstallation: loadInstallationForWeb,
		browser,
		createAuthClient: options?.authenticated
			? () => createAuthenticatedAuthClient()
			: undefined,
	});
	browser.runtime.onMessage.addListener((message) =>
		syncHandler.handleMessage(message),
	);
}

function createAuthenticatedAuthClient(): AmagiAuthClient {
	const snapshot = {
		metadata: { principal: { subject: "user-1" } },
	};

	return {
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
				return snapshot;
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
}

/** A bookmarks bar holding one bookmark, which the returned list follows. */
function mockBookmarksBar() {
	const bar = [{ id: "10", title: "Local", url: "https://local.example/" }];
	const bookmarksApi = browser.bookmarks as unknown as {
		getTree: () => Promise<unknown[]>;
		create: (details: {
			title: string;
			url: string;
			index?: number;
		}) => Promise<unknown>;
	};
	vi.spyOn(bookmarksApi, "getTree").mockImplementation(async () => [
		{
			id: "0",
			title: "",
			children: [
				{
					id: "1",
					parentId: "0",
					title: "Bookmarks bar",
					children: bar.map((node, index) => ({
						...node,
						parentId: "1",
						index,
					})),
				},
			],
		},
	]);
	vi.spyOn(bookmarksApi, "create").mockImplementation(async (details) => {
		const node = { id: "900", title: details.title, url: details.url };
		bar.splice(details.index ?? bar.length, 0, node);
		return node;
	});
	return bar;
}

function stubSyncFetch() {
	const requests: Array<{ call: string; body: unknown }> = [];
	const binding = {
		id: "binding-1",
		peerId: "client-1",
		libraryId: "library-1",
		profileId: null,
		remoteSubtreeRootId: "root",
		localAnchorExternalId: "1",
		localAnchorKind: "toolbar",
		localAnchorTitle: "Bookmarks bar",
		direction: "bidirectional",
		enabled: true,
		baseClock: 0,
		lastSyncedAt: null,
	};
	const plan = { planId: "plan-1", bindingId: "binding-1", items: [] };
	vi.stubGlobal(
		"fetch",
		async (input: URL | RequestInfo, init?: RequestInit) => {
			const url =
				input instanceof Request ? new URL(input.url) : new URL(String(input));
			const call = `${init?.method} ${url.pathname}`;
			const body = init?.body ? JSON.parse(String(init.body)) : null;
			requests.push({ call, body });
			switch (call) {
				case "POST /api/v1/sync/peers/register":
					return jsonResponse({
						spoke: { ...body.spoke, id: "device-1" },
						peer: { ...peerView(), ...body.peer },
						defaultProfile: syncProfileView(),
					});
				case "POST /api/v1/sync/session/start":
					return jsonResponse({
						peer: peerView(),
						selectedProfile: syncProfileView(),

						libraries: [],

						serverTime: "2026-12-01T00:00:00Z",
					});
				case "PUT /api/v1/sync/bindings":
					return jsonResponse(binding);
				case "GET /api/v1/sync/bindings":
					return jsonResponse({ bindings: [binding] });
				case "DELETE /api/v1/sync/bindings/binding-1":
					return jsonResponse({ deleted: true, id: "binding-1" });
				case "POST /api/v1/sync/preview":
					return jsonResponse({ ...plan, status: "draft" });
				case "POST /api/v1/sync/plans/plan-1/resolve":
					return jsonResponse({ ...plan, status: "ready" });
				case "POST /api/v1/sync/plans/plan-1/apply":
					return jsonResponse({
						applied: true,
						planId: "plan-1",
						bindingId: "binding-1",
						newClock: 45,
						updatedLocalAnchorExternalId: null,
						serverCreatedMappings: [],
						reconciledMappings: [],
						localApplyOps: [
							{
								opId: "op:1",
								kind: "create",
								phase: 1,
								serverNodeId: "node-1",
								clientExternalId: null,
								parentServerNodeId: "root",
								parentClientExternalId: null,
								nodeType: "bookmark",
								title: "Cloud",
								url: "https://cloud.example/",
								targetIndex: 0,
							},
							// Chrome has no separators; this one is passed over.
							{
								opId: "op:2",
								kind: "create",
								phase: 1,
								serverNodeId: "line-1",
								clientExternalId: null,
								parentServerNodeId: "root",
								parentClientExternalId: null,
								nodeType: "separator",
								title: "",
								url: null,
								targetIndex: 1,
							},
						],
					});
				case "POST /api/v1/sync/plans/plan-1/ack":
					return jsonResponse({
						acked: true,
						baseClock: 45,
						cursor: {
							peerId: "client-1",
							libraryId: "library-1",
							lastAppliedClock: 45,
							lastSyncAt: null,
						},
					});
				default:
					return new Response(`unhandled ${call}`, { status: 404 });
			}
		},
	);
	return requests;
}

function jsonResponse(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), { status });
}

function peerView() {
	return {
		id: "client-1",
		spokeId: "device-1",
		browserFamily: "chrome",
		hostProfileName: "Default",
		localStoreKey: "browser-bookmarks",
		installationId: "ext-1",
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
