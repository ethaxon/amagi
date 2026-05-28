import type { HttpRequestOptions, HttpService } from "@ethaxon/amagi-app-core";
import { describe, expect, it, vi } from "vitest";

import { createDashboardApiClient } from "../api";

describe("dashboard api client", () => {
	it("passes relative dashboard paths and oidc headers through HttpService", async () => {
		const httpService = createMockHttpService(
			vi.fn(async (request) => {
				expect(request.url).toBe("/api/v1/dashboard/sync-profiles");
				expect(request.apiBaseUrl).toBe("http://127.0.0.1:7800");
				expect(request.headers).toMatchObject({
					accept: "application/json",
					"x-amagi-oidc-source": "default",
				});
				expect(new Headers(request.headers).get("authorization")).toBeNull();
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
			}),
		);

		const client = createDashboardApiClient({
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
			},
			httpService,
		});

		await expect(client.listSyncProfiles()).resolves.toHaveLength(1);
	});

	it("throws a typed dashboard api error for error payloads", async () => {
		const client = createDashboardApiClient({
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
			},
			httpService: createMockHttpService(
				async () =>
					new Response(
						JSON.stringify({
							code: "unauthenticated",
							message: "missing binding",
							source: null,
						}),
						{ status: 401 },
					),
			),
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
			},
			httpService: createMockHttpService(
				async () =>
					new Response("upstream unavailable", {
						status: 503,
						statusText: "Service Unavailable",
					}),
			),
		});

		await expect(
			client.createLibrary({ name: "Default", kind: "normal" }),
		).rejects.toMatchObject({
			name: "DashboardApiError",
			code: "http_error",
			message: "upstream unavailable",
		});
	});

	it("does not send Authorization from the client layer", async () => {
		const httpService = createMockHttpService(
			vi.fn(async (request) => {
				expect(new Headers(request.headers).get("authorization")).toBeNull();
				expect(request.headers).toMatchObject({
					"x-amagi-oidc-source": "default",
				});
				return new Response(JSON.stringify([]), { status: 200 });
			}),
		);

		const client = createDashboardApiClient({
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
			},
			httpService,
		});

		await expect(client.listSyncProfiles()).resolves.toEqual([]);
	});

	it("creates a normal library with typed payload headers through HttpService", async () => {
		const httpService = createMockHttpService(
			vi.fn(async (request) => {
				expect(request.url).toBe("/api/v1/dashboard/libraries");
				expect(request.apiBaseUrl).toBe("http://127.0.0.1:7800");
				expect(request.method).toBe("POST");
				expect(request.headers).toMatchObject({
					accept: "application/json",
					"x-amagi-oidc-source": "default",
					"content-type": "application/json",
				});
				expect(new Headers(request.headers).get("authorization")).toBeNull();
				expect(request.body).toBe(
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
			}),
		);

		const client = createDashboardApiClient({
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
			},
			httpService,
		});

		await expect(
			client.createLibrary({ name: "Default", kind: "normal" }),
		).resolves.toMatchObject({
			library: { id: "library-1", kind: "normal", name: "Default" },
		});
	});

	it("calls HTML import preview, apply, and export endpoints with typed payloads", async () => {
		const calls: Array<{
			apiBaseUrl?: string | URL | null;
			body?: unknown;
			method?: string;
			url: string;
		}> = [];
		const httpService = createMockHttpService(
			vi.fn(async (request) => {
				calls.push({
					url: String(request.url),
					apiBaseUrl: request.apiBaseUrl,
					method: request.method,
					body: request.body ? JSON.parse(String(request.body)) : undefined,
				});
				if (String(request.url).endsWith("/imports/html/preview")) {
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
				if (String(request.url).endsWith("/imports/html/apply")) {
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
			}),
		);

		const client = createDashboardApiClient({
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
			},
			httpService,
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
				url: "/api/v1/dashboard/libraries/library-1/imports/html/preview",
				apiBaseUrl: "http://127.0.0.1:7800",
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
				url: "/api/v1/dashboard/libraries/library-1/imports/html/apply",
				apiBaseUrl: "http://127.0.0.1:7800",
				method: "POST",
				body: { previewId: "preview-1", confirm: true },
			},
			{
				url: "/api/v1/dashboard/libraries/library-1/exports/html",
				apiBaseUrl: "http://127.0.0.1:7800",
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
		const request = vi.fn();

		expect(() =>
			createDashboardApiClient({
				connection: {
					apiBaseUrl: "http://example.com:7800",
					oidcSource: "default",
				},
				httpService: { request } satisfies HttpService,
			}),
		).toThrow(
			"API Base URL must use https://, http://localhost, or http://127.0.0.1.",
		);
		expect(request).not.toHaveBeenCalled();
	});
});

function createMockHttpService(
	request: (options: HttpRequestOptions) => Promise<Response>,
): HttpService {
	return { request };
}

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
