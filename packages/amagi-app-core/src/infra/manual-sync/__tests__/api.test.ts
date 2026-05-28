import { describe, expect, it, vi } from "vitest";
import type { HttpRequestOptions, HttpService } from "../../http";

import { AmagiApiError, AmagiSyncApiClient } from "../index";

describe("AmagiSyncApiClient", () => {
	it("passes relative sync paths and bearer headers through HttpService", async () => {
		let capturedRequest: HttpRequestOptions | null = null;
		const client = new AmagiSyncApiClient({
			baseUrl: "https://example.com/api",
			bearerToken: "secret-token",
			oidcSource: "primary",
			httpService: createMockHttpService(async (request) => {
				capturedRequest = request;
				return new Response(
					JSON.stringify({
						device: {
							id: "device-1",
							deviceName: "Mac",
							deviceType: "desktop",
							platform: "macos",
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
							name: "Default",
							mode: "manual",
							defaultDirection: "bidirectional",
							conflictPolicy: "manual",
							enabled: true,
							rules: [],
						},
						cursorSummaries: [],
					}),
					{ status: 201, headers: { "content-type": "application/json" } },
				);
			}),
		});

		await client.registerClient({
			device: {
				deviceId: null,
				deviceName: "My Mac",
				deviceType: "desktop",
				platform: "macos",
			},
			browserClient: {
				browserFamily: "chrome",
				browserProfileName: "Default",
				extensionInstanceId: "ext-1",
				capabilities: {},
			},
		});

		expect(capturedRequest).toMatchObject({
			url: "/api/v1/sync/clients/register",
			apiBaseUrl: "https://example.com/api/",
		});
		if (!capturedRequest) {
			throw new Error("expected HttpService request to be captured");
		}
		const request = capturedRequest as HttpRequestOptions;
		expect(new Headers(request.headers).get("authorization")).toBe(
			"Bearer secret-token",
		);
		expect(new Headers(request.headers).get("x-amagi-oidc-source")).toBe(
			"primary",
		);
	});

	it("redacts bearer tokens from structured errors", async () => {
		const client = new AmagiSyncApiClient({
			baseUrl: "https://example.com/",
			bearerToken: "secret-token",
			httpService: createMockHttpService(
				async () =>
					new Response(
						JSON.stringify({
							code: "unauthenticated",
							message: "Authorization Bearer secret-token is invalid",
						}),
						{ status: 401, headers: { "content-type": "application/json" } },
					),
			),
		});

		const error = await client
			.startSession({
				browserClientId: "client-1",
				preferredProfileId: null,
				localCapabilitySummary: {},
			})
			.catch((reason: unknown) => reason);

		expect(error).toBeInstanceOf(AmagiApiError);
		expect(error).toMatchObject({ code: "unauthenticated", status: 401 });
		expect((error as Error).message).toMatch(/Bearer \[redacted\]/u);
		expect((error as Error).message).not.toMatch(/secret-token/u);
	});

	it("uses the default fetch-backed HttpService when no HttpService is provided", async () => {
		const originalFetch = globalThis.fetch;
		let capturedThis: typeof globalThis | undefined;
		const globalFetch = vi.fn(function (
			this: typeof globalThis,
			_input: URL | RequestInfo,
			_init?: RequestInit,
		) {
			capturedThis = this;
			return Promise.resolve(
				new Response(
					JSON.stringify({
						device: {
							id: "device-1",
							deviceName: "Mac",
							deviceType: "desktop",
							platform: "macos",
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
							name: "Default",
							mode: "manual",
							defaultDirection: "bidirectional",
							conflictPolicy: "manual",
							enabled: true,
							rules: [],
						},
						cursorSummaries: [],
					}),
					{ status: 201, headers: { "content-type": "application/json" } },
				),
			);
		});

		globalThis.fetch = globalFetch as typeof fetch;

		try {
			const client = new AmagiSyncApiClient({
				baseUrl: "https://example.com/api",
				bearerToken: "secret-token",
			});

			await client.registerClient({
				device: {
					deviceId: null,
					deviceName: "My Mac",
					deviceType: "desktop",
					platform: "macos",
				},
				browserClient: {
					browserFamily: "chrome",
					browserProfileName: "Default",
					extensionInstanceId: "ext-1",
					capabilities: {},
				},
			});

			expect(capturedThis).toBe(globalThis);
			expect(globalFetch).toHaveBeenCalledOnce();
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	function createMockHttpService(
		request: (options: HttpRequestOptions) => Promise<Response>,
	): HttpService {
		return { request };
	}
});
