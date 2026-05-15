import { describe, expect, it, vi } from "vitest";

import { createDashboardApiClient } from "../api";

describe("dashboard api client", () => {
	it("sends camelCase dashboard headers and returns profile data", async () => {
		const fetchImpl = vi.fn(
			async (input: URL | RequestInfo, init?: RequestInit) => {
				expect(String(input)).toBe(
					"http://127.0.0.1:7800/api/v1/dashboard/sync-profiles",
				);
				expect(init?.headers).toMatchObject({
					authorization: "Bearer sdk-token",
					"x-amagi-oidc-source": "default",
				});
				return new Response(
					JSON.stringify([
						{
							id: "profile-1",
							name: "Default",
							mode: "manual",
							defaultDirection: "bidirectional",
							conflictPolicy: "manual",
							enabled: true,
							rules: [],
							targets: [],
						},
					]),
					{ status: 200 },
				);
			},
		);

		const client = createDashboardApiClient({
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
				devBearerToken: "dev-token",
			},
			authorizationHeader: "Bearer sdk-token",
			fetchImpl: fetchImpl as typeof fetch,
		});

		await expect(client.listSyncProfiles()).resolves.toHaveLength(1);
	});

	it("throws a typed dashboard api error for error payloads", async () => {
		const client = createDashboardApiClient({
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
				devBearerToken: "dev-token",
			},
			fetchImpl: (async () =>
				new Response(
					JSON.stringify({
						code: "unauthenticated",
						message: "missing binding",
						source: null,
					}),
					{ status: 401 },
				)) as typeof fetch,
		});

		await expect(client.listSyncProfiles()).rejects.toMatchObject({
			name: "DashboardApiError",
			code: "unauthenticated",
			message: "missing binding",
		});
	});

	it("throws an http_error when a failure response is not a dashboard error payload", async () => {
		const client = createDashboardApiClient({
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
				devBearerToken: "dev-token",
			},
			fetchImpl: (async () =>
				new Response("upstream unavailable", {
					status: 503,
					statusText: "Service Unavailable",
				})) as typeof fetch,
		});

		await expect(
			client.createLibrary({ name: "Default", kind: "normal" }),
		).rejects.toMatchObject({
			name: "DashboardApiError",
			code: "http_error",
			message: "upstream unavailable",
		});
	});

	it("falls back to the dev bearer token when no auth helper header is provided", async () => {
		const fetchImpl = vi.fn(
			async (_input: URL | RequestInfo, init?: RequestInit) => {
				expect(init?.headers).toMatchObject({
					authorization: "Bearer dev-token",
					"x-amagi-oidc-source": "default",
				});
				return new Response(JSON.stringify([]), { status: 200 });
			},
		);

		const client = createDashboardApiClient({
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
				devBearerToken: "dev-token",
			},
			fetchImpl: fetchImpl as typeof fetch,
		});

		await expect(client.listSyncProfiles()).resolves.toEqual([]);
	});

	it("creates a normal library with the SDK authorization header", async () => {
		const fetchImpl = vi.fn(
			async (input: URL | RequestInfo, init?: RequestInit) => {
				expect(String(input)).toBe(
					"http://127.0.0.1:7800/api/v1/dashboard/libraries",
				);
				expect(init?.method).toBe("POST");
				expect(init?.headers).toMatchObject({
					authorization: "Bearer sdk-token",
					"x-amagi-oidc-source": "default",
					"content-type": "application/json",
				});
				expect(init?.body).toBe(
					JSON.stringify({ name: "Default", kind: "normal" }),
				);
				return new Response(
					JSON.stringify({
						library: {
							id: "library-1",
							kind: "normal",
							name: "Default",
							currentRevisionClock: 1,
							createdAt: "2026-05-05T00:00:00Z",
							updatedAt: "2026-05-05T00:00:00Z",
						},
						nodes: [],
					}),
					{ status: 201 },
				);
			},
		);

		const client = createDashboardApiClient({
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
				devBearerToken: "",
			},
			authorizationHeader: "Bearer sdk-token",
			fetchImpl: fetchImpl as typeof fetch,
		});

		await expect(
			client.createLibrary({ name: "Default", kind: "normal" }),
		).resolves.toMatchObject({
			library: { id: "library-1", kind: "normal", name: "Default" },
		});
	});

	it("calls HTML import preview, apply, and export endpoints with typed payloads", async () => {
		const calls: Array<{ url: string; method?: string; body?: unknown }> = [];
		const fetchImpl = vi.fn(
			async (input: URL | RequestInfo, init?: RequestInit) => {
				calls.push({
					url: String(input),
					method: init?.method,
					body: init?.body ? JSON.parse(String(init.body)) : undefined,
				});
				if (String(input).endsWith("/imports/html/preview")) {
					return new Response(
						JSON.stringify({
							previewId: "preview-1",
							libraryId: "library-1",
							targetParentId: "root",
							mode: "merge_import",
							expiresAt: "2026-05-19T00:15:00Z",
							summary: emptyImportSummary(),
						}),
						{ status: 200 },
					);
				}
				if (String(input).endsWith("/imports/html/apply")) {
					return new Response(
						JSON.stringify({
							library: {
								id: "library-1",
								kind: "normal",
								name: "Default",
								currentRevisionClock: 2,
								createdAt: "2026-05-19T00:00:00Z",
								updatedAt: "2026-05-19T00:00:00Z",
							},
							nodes: [],
							summary: emptyImportSummary(),
						}),
						{ status: 200 },
					);
				}
				return new Response(
					JSON.stringify({
						filename: "amagi-bookmarks.html",
						contentType: "text/html; charset=utf-8",
						html: "<DL><p></DL><p>",
						summary: {
							foldersExported: 0,
							bookmarksExported: 0,
							separatorsExported: 0,
							excludedSubtrees: 0,
						},
					}),
					{ status: 200 },
				);
			},
		);

		const client = createDashboardApiClient({
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
				devBearerToken: "dev-token",
			},
			fetchImpl: fetchImpl as typeof fetch,
		});

		await client.previewHtmlImport({
			libraryId: "library-1",
			input: {
				targetParentId: "root",
				mode: "merge_import",
				html: "<DL><p></DL><p>",
				filename: "bookmarks.html",
				excludeNodeIds: [],
				excludePaths: ["Archive"],
				excludeTitles: ["Skip"],
			},
		});
		await client.applyHtmlImport({
			libraryId: "library-1",
			input: { previewId: "preview-1", confirm: true },
		});
		await client.exportHtml({
			libraryId: "library-1",
			input: {
				rootNodeId: "root",
				mode: "merge_export",
				excludeNodeIds: ["node-1"],
				excludePaths: [],
				excludeTitles: [],
			},
		});

		expect(calls).toEqual([
			{
				url: "http://127.0.0.1:7800/api/v1/dashboard/libraries/library-1/imports/html/preview",
				method: "POST",
				body: {
					targetParentId: "root",
					mode: "merge_import",
					html: "<DL><p></DL><p>",
					filename: "bookmarks.html",
					excludeNodeIds: [],
					excludePaths: ["Archive"],
					excludeTitles: ["Skip"],
				},
			},
			{
				url: "http://127.0.0.1:7800/api/v1/dashboard/libraries/library-1/imports/html/apply",
				method: "POST",
				body: { previewId: "preview-1", confirm: true },
			},
			{
				url: "http://127.0.0.1:7800/api/v1/dashboard/libraries/library-1/exports/html",
				method: "POST",
				body: {
					rootNodeId: "root",
					mode: "merge_export",
					excludeNodeIds: ["node-1"],
					excludePaths: [],
					excludeTitles: [],
				},
			},
		]);
	});

	it("rejects invalid API base URL before sending requests", async () => {
		const fetchImpl = vi.fn();

		expect(() =>
			createDashboardApiClient({
				connection: {
					apiBaseUrl: "http://example.com:7800",
					oidcSource: "default",
					devBearerToken: "dev-token",
				},
				fetchImpl: fetchImpl as typeof fetch,
			}),
		).toThrow(
			"API Base URL must use https://, http://localhost, or http://127.0.0.1.",
		);
		expect(fetchImpl).not.toHaveBeenCalled();
	});
});

function emptyImportSummary() {
	return {
		foldersCreated: 0,
		bookmarksCreated: 0,
		nodesUpdated: 0,
		nodesDeleted: 0,
		nodesSkipped: 0,
		duplicatesMerged: 0,
		excludedSubtrees: 0,
		warnings: [],
	};
}
