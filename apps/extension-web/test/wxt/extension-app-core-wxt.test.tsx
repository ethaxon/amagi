import type { HttpRequestOptions, HttpService } from "@ethaxon/amagi-app-core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { createExtensionDashboardClientFactory } from "../../src/app/dashboard-client";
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

	it("renders the shared AppCore shell immediately before async config bootstrap completes", () => {
		const markup = renderToStaticMarkup(<ExtensionApp surface="options" />);

		expect(markup).not.toContain("Loading extension shell");
		expect(markup).not.toContain(
			"Loading client settings from browser storage...",
		);
	});

	it("returns no dashboard client until extension auth context is available", () => {
		const clientFactory = createExtensionDashboardClientFactory(
			createMockHttpService(async () => new Response("", { status: 200 })),
		);

		expect(
			clientFactory({
				...dashboardClientOptions,
				authorizationHeader: "",
			}),
		).toBeNull();
		expect(
			clientFactory({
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
			apiBaseUrl?: string | URL | null;
			headers: Record<string, string>;
			method: string | undefined;
			url: string;
		}> = [];
		const clientFactory = createExtensionDashboardClientFactory(
			createMockHttpService(async (request) => {
				calls.push({
					apiBaseUrl: request.apiBaseUrl,
					headers: headersToRecord(request.headers),
					method: request.method,
					url: String(request.url),
				});

				if (String(request.url).endsWith("/api/v1/dashboard/libraries")) {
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
			}),
		);

		const client = clientFactory(dashboardClientOptions);
		expect(client).not.toBeNull();

		await expect(client?.listLibraries()).resolves.toHaveLength(1);
		await expect(client?.getLibraryTree("library")).resolves.toMatchObject({
			library: { id: "library" },
		});

		expect(calls).toEqual([
			{
				apiBaseUrl: "http://127.0.0.1:7800",
				headers: {
					accept: "application/json",
					"x-amagi-oidc-source": "default",
				},
				method: "GET",
				url: "/api/v1/dashboard/libraries",
			},
			{
				apiBaseUrl: "http://127.0.0.1:7800",
				headers: {
					accept: "application/json",
					"x-amagi-oidc-source": "default",
				},
				method: "GET",
				url: "/api/v1/dashboard/libraries/library/tree",
			},
		]);
	});

	it("maps bookmark CRUD methods onto dashboard endpoints", async () => {
		const calls: Array<{
			apiBaseUrl?: string | URL | null;
			body: unknown;
			method: string | undefined;
			url: string;
		}> = [];
		const clientFactory = createExtensionDashboardClientFactory(
			createMockHttpService(async (request) => {
				calls.push({
					apiBaseUrl: request.apiBaseUrl,
					body: request.body ? JSON.parse(String(request.body)) : undefined,
					method: request.method,
					url: String(request.url),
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
			}),
		);

		const client = clientFactory(dashboardClientOptions);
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
				apiBaseUrl: "http://127.0.0.1:7800",
				body: {
					parentId: "root",
					nodeType: "bookmark",
					title: "Created from extension",
					url: "https://created.example",
				},
				method: "POST",
				url: "/api/v1/dashboard/libraries/library/nodes",
			},
			{
				apiBaseUrl: "http://127.0.0.1:7800",
				body: {
					title: "Updated",
					sortKey: "updated",
					url: "https://updated.example",
				},
				method: "PATCH",
				url: "/api/v1/dashboard/nodes/bookmark",
			},
			{
				apiBaseUrl: "http://127.0.0.1:7800",
				body: {
					parentId: "folder",
					sortKey: "moved",
				},
				method: "POST",
				url: "/api/v1/dashboard/nodes/bookmark/move",
			},
			{
				apiBaseUrl: "http://127.0.0.1:7800",
				body: {
					recursive: true,
				},
				method: "POST",
				url: "/api/v1/dashboard/nodes/bookmark/delete",
			},
			{
				apiBaseUrl: "http://127.0.0.1:7800",
				body: {},
				method: "POST",
				url: "/api/v1/dashboard/nodes/bookmark/restore",
			},
		]);
	});

	it("surfaces structured dashboard API errors from the shared host adapter", async () => {
		const clientFactory = createExtensionDashboardClientFactory(
			createMockHttpService(
				async () =>
					new Response(
						JSON.stringify({
							code: "html_import_preview_expired",
							message: "preview expired",
							source: null,
						}),
						{ status: 409 },
					),
			),
		);

		const client = clientFactory(dashboardClientOptions);
		await expect(client?.listLibraries()).rejects.toMatchObject({
			code: "html_import_preview_expired",
			message: "preview expired",
		});
	});
});

function createMockHttpService(
	request: (options: HttpRequestOptions) => Promise<Response>,
): HttpService {
	return { request };
}

function headersToRecord(headers?: HeadersInit): Record<string, string> {
	return Object.fromEntries(new Headers(headers).entries());
}

function jsonResponse(value: unknown): Response {
	return new Response(JSON.stringify(value), {
		status: 200,
		headers: { "content-type": "application/json" },
	});
}
