import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { extensionDashboardClientFactory } from "../../src/app/dashboard-client";
import {
	createExtensionManualSyncClient,
	ExtensionApp,
} from "../../src/app/providers";
import { ExtensionMessageType } from "../../src/extension/messaging";

const dashboardClientOptions = {
	apiBaseUrl: "http://127.0.0.1:7800",
	authorizationHeader: "Bearer test-token",
	selectedAuthSource: "default",
};

describe("extension AppCore host", () => {
	beforeEach(() => {
		fakeBrowser.reset();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("renders the shared AppCore bootstrap shell before async config bootstrap completes", () => {
		const markup = renderToStaticMarkup(<ExtensionApp surface="options" />);

		expect(markup).toContain("Amagi Extension");
		expect(markup).toContain("Loading extension shell");
		expect(markup).toContain("Loading client settings from browser storage...");
	});

	it("returns no dashboard client until extension auth context is available", () => {
		expect(
			extensionDashboardClientFactory({
				...dashboardClientOptions,
				authorizationHeader: "",
			}),
		).toBeNull();
		expect(
			extensionDashboardClientFactory({
				...dashboardClientOptions,
				selectedAuthSource: "",
			}),
		).toBeNull();
	});

	it("maps manual sync status, preview, and apply through the AppCore host bridge", async () => {
		const previewSummary = {
			serverToLocal: 0,
			localToServerAccepted: 1,
			conflicts: 0,
		};
		const sendMessage = vi.fn(async (message: { type: string }) => {
			switch (message.type) {
				case ExtensionMessageType.Status:
					return {
						status: "idle",
						message: "manual sync is idle",
						previewSummary: null,
					};
				case ExtensionMessageType.Preview:
					return {
						status: "awaiting-confirmation",
						libraryId: "library-1",
						newClock: null,
						preview: {
							previewId: "preview-1",
							expiresAt: "2026-05-21T00:10:00Z",
							summary: previewSummary,
							serverOps: [],
							acceptedLocalMutations: [],
							conflicts: [],
						},
					};
				case ExtensionMessageType.Apply:
					return {
						status: "synced",
						libraryId: "library-1",
						newClock: 2,
						preview: {
							previewId: "preview-1",
							expiresAt: "2026-05-21T00:10:00Z",
							summary: previewSummary,
							serverOps: [],
							acceptedLocalMutations: [],
							conflicts: [],
						},
					};
				default:
					throw new Error(`unexpected message: ${message.type}`);
			}
		});
		const manualSyncClient = createExtensionManualSyncClient({
			runtime: { sendMessage },
		} as never);

		await expect(manualSyncClient.readState()).resolves.toEqual({
			status: "idle",
			message: "manual sync is idle",
			previewSummary: null,
		});
		await expect(manualSyncClient.runPreview()).resolves.toEqual({
			status: "awaiting-confirmation",
			message: "manual sync preview is ready for confirmation",
			previewSummary,
		});
		await expect(manualSyncClient.runApply()).resolves.toEqual({
			status: "synced",
			message: "manual sync completed successfully",
			previewSummary,
		});

		expect(sendMessage.mock.calls).toEqual([
			[{ type: ExtensionMessageType.Status }],
			[{ type: ExtensionMessageType.Preview }],
			[{ type: ExtensionMessageType.Apply }],
		]);
	});

	it("preserves extension manual sync guidance errors through the AppCore host bridge", async () => {
		const sendMessage = vi.fn(async () => ({
			status: "error",
			message:
				"No normal library is available for manual sync. Open Dashboard, create a normal demo library, then run Preview Manual Sync again.",
			previewSummary: null,
		}));
		const manualSyncClient = createExtensionManualSyncClient({
			runtime: { sendMessage },
		} as never);

		await expect(manualSyncClient.runPreview()).resolves.toEqual({
			status: "error",
			message:
				"No normal library is available for manual sync. Open Dashboard, create a normal demo library, then run Preview Manual Sync again.",
			previewSummary: null,
		});
		expect(sendMessage).toHaveBeenCalledWith({
			type: ExtensionMessageType.Preview,
		});
	});

	it("maps library requests through the shared extension dashboard adapter", async () => {
		const calls: Array<{
			headers: Record<string, string>;
			method: string | undefined;
			url: string;
		}> = [];
		const fetchImpl: typeof fetch = async (input, init) => {
			calls.push({
				headers: headersToRecord(init?.headers),
				method: init?.method,
				url: String(input),
			});

			if (String(input).endsWith("/api/v1/dashboard/libraries")) {
				return jsonResponse([
					{
						id: "library",
						kind: "normal",
						name: "Extension",
						currentRevisionClock: 1,
						createdAt: "2026-05-21T00:00:00Z",
						updatedAt: "2026-05-21T00:00:00Z",
					},
				]);
			}

			return jsonResponse({
				library: {
					id: "library",
					kind: "normal",
					name: "Extension",
					currentRevisionClock: 1,
					createdAt: "2026-05-21T00:00:00Z",
					updatedAt: "2026-05-21T00:00:00Z",
				},
				nodes: [],
			});
		};

		vi.stubGlobal("fetch", fetchImpl);

		const client = extensionDashboardClientFactory(dashboardClientOptions);
		expect(client).not.toBeNull();

		await expect(client?.listLibraries()).resolves.toHaveLength(1);
		await expect(client?.getLibraryTree("library")).resolves.toMatchObject({
			library: { id: "library" },
		});

		expect(calls).toEqual([
			{
				headers: {
					accept: "application/json",
					authorization: "Bearer test-token",
					"x-amagi-oidc-source": "default",
				},
				method: "GET",
				url: "http://127.0.0.1:7800/api/v1/dashboard/libraries",
			},
			{
				headers: {
					accept: "application/json",
					authorization: "Bearer test-token",
					"x-amagi-oidc-source": "default",
				},
				method: "GET",
				url: "http://127.0.0.1:7800/api/v1/dashboard/libraries/library/tree",
			},
		]);
	});

	it("maps bookmark CRUD methods onto dashboard endpoints", async () => {
		const calls: Array<{
			body: unknown;
			method: string | undefined;
			url: string;
		}> = [];
		const fetchImpl: typeof fetch = async (input, init) => {
			calls.push({
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
				method: init?.method,
				url: String(input),
			});

			return jsonResponse({
				id: "bookmark",
				libraryId: "library",
				parentId: "root",
				nodeType: "bookmark",
				title: "Example",
				url: "https://example.com",
				urlNormalized: "https://example.com",
				sortKey: "a",
				isDeleted: false,
				createdAt: "2026-05-21T00:00:00Z",
				updatedAt: "2026-05-21T00:00:00Z",
			});
		};

		vi.stubGlobal("fetch", fetchImpl);

		const client = extensionDashboardClientFactory(dashboardClientOptions);
		expect(client).not.toBeNull();

		await client?.createNode({
			libraryId: "library",
			input: {
				parentId: "root",
				nodeType: "bookmark",
				title: "Created from extension",
				url: "https://created.example",
			},
		});
		await client?.updateNode({
			nodeId: "bookmark",
			input: {
				title: "Updated",
				sortKey: "updated",
				url: "https://updated.example",
			},
		});
		await client?.moveNode({
			nodeId: "bookmark",
			input: {
				parentId: "folder",
				sortKey: "moved",
			},
		});
		await client?.deleteNode({
			nodeId: "bookmark",
			input: { recursive: true },
		});
		await client?.restoreNode("bookmark");

		expect(calls).toEqual([
			{
				body: {
					parentId: "root",
					nodeType: "bookmark",
					title: "Created from extension",
					url: "https://created.example",
				},
				method: "POST",
				url: "http://127.0.0.1:7800/api/v1/dashboard/libraries/library/nodes",
			},
			{
				body: {
					title: "Updated",
					sortKey: "updated",
					url: "https://updated.example",
				},
				method: "PATCH",
				url: "http://127.0.0.1:7800/api/v1/dashboard/nodes/bookmark",
			},
			{
				body: {
					parentId: "folder",
					sortKey: "moved",
				},
				method: "POST",
				url: "http://127.0.0.1:7800/api/v1/dashboard/nodes/bookmark/move",
			},
			{
				body: {
					recursive: true,
				},
				method: "POST",
				url: "http://127.0.0.1:7800/api/v1/dashboard/nodes/bookmark/delete",
			},
			{
				body: {},
				method: "POST",
				url: "http://127.0.0.1:7800/api/v1/dashboard/nodes/bookmark/restore",
			},
		]);
	});

	it("surfaces structured dashboard API errors from the shared host adapter", async () => {
		const fetchImpl: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					code: "html_import_preview_expired",
					message: "preview expired",
					source: null,
				}),
				{ status: 409 },
			);

		vi.stubGlobal("fetch", fetchImpl);

		const client = extensionDashboardClientFactory(dashboardClientOptions);
		await expect(client?.listLibraries()).rejects.toMatchObject({
			code: "html_import_preview_expired",
			message: "preview expired",
		});
	});
});

function headersToRecord(headers?: HeadersInit): Record<string, string> {
	return Object.fromEntries(new Headers(headers).entries());
}

function jsonResponse(value: unknown): Response {
	return new Response(JSON.stringify(value), {
		status: 200,
		headers: { "content-type": "application/json" },
	});
}
