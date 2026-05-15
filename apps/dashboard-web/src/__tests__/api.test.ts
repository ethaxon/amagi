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
