import { describe, expect, it } from "vitest";
import type { HttpRequestOptions, HttpService } from "../../http";

import { AmagiSyncApiClient, SyncApiError } from "../index";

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
						spoke: {
							id: "device-1",
							clientApp: "amagi-extension",
							spokeName: "Mac",
							spokeType: "desktop",
							platform: "macos",
							trustLevel: "trusted",
							lastSeenAt: null,
						},
						peer: {
							id: "client-1",
							spokeId: "device-1",
							browserFamily: "chrome",
							hostProfileName: "Default",
							localStoreKey: "browser-bookmarks",
							capabilities: {},
							lastSeenAt: null,
						},
						defaultProfile: {
							id: "profile-1",
							name: "Default",
							mode: "manual",
							scheduleIntervalMinutes: null,
							defaultDirection: "bidirectional",
							conflictPolicy: "manual",
							enabled: true,
							rules: [],
						},
					}),
					{ status: 201, headers: { "content-type": "application/json" } },
				);
			}),
		});

		await client.registerPeer({
			spoke: {
				installationId: "ext-1",
				spokeId: null,
			},
			peer: {
				hostProfileName: "Default",
				localStoreKey: "browser-bookmarks",
				capabilities: {},
			},
		});

		expect(capturedRequest).toMatchObject({
			url: "/api/v1/sync/peers/register",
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

	it("posts mapping rebuilds", async () => {
		const requests: HttpRequestOptions[] = [];
		const client = new AmagiSyncApiClient({
			baseUrl: "https://example.com/",
			bearerToken: "secret-token",
			oidcSource: "primary",
			httpService: createMockHttpService(async (request) => {
				requests.push(request);
				return new Response("{}", { status: 200 });
			}),
		});
		const body = {
			peerId: "client-1",
			libraryId: "library-1",
			profileId: "profile-1",
			dryRun: true,
			localNodes: [],
		};
		await client.rebuildMappings(body);
		expect(requests[0]).toMatchObject({
			url: "/api/v1/sync/mappings/rebuild",
			method: "POST",
		});
		expect(JSON.parse(String(requests[0]?.body))).toEqual(body);
		expect(new Headers(requests[0]?.headers).get("x-amagi-oidc-source")).toBe(
			"primary",
		);
	});

	it("sends every binding and plan call to its own endpoint", async () => {
		const requests: HttpRequestOptions[] = [];
		const client = new AmagiSyncApiClient({
			baseUrl: "https://example.com/",
			bearerToken: "secret-token",
			oidcSource: "primary",
			httpService: createMockHttpService(async (request) => {
				requests.push(request);
				return new Response("{}", { status: 200 });
			}),
		});
		const binding = {
			peerId: "client-1",
			libraryId: "library-1",
			remoteSubtreeRootId: null,
			localAnchorExternalId: "1",
			localAnchorKind: "toolbar",
			localAnchorTitle: "Bookmarks bar",
			direction: "bidirectional",
		} as const;
		const preview = {
			localSnapshotComplete: true,
			canCreateSeparators: false,
			bindingId: "binding-1",
			profileId: "profile-1",
			directionOverride: null,
			localAnchorExternalId: "1",
			localNodes: [
				{
					clientExternalId: "101",
					parentClientExternalId: "1",
					nodeType: "folder",
					title: "Reading",
					url: null,
					index: 0,
				},
			],
		} as const;
		const resolve = {
			itemResolutions: [{ itemId: "entity:1", decision: "split_match" }],
			wrapperDecision: "reanchor_to_inner_root",
			bulkAction: { kind: "accept_all_suggested", conflictKindFilter: null },
		} as const;
		const ack = {
			appliedClock: 45,
			localCreatedMappings: [
				{ serverNodeId: "node-1", clientExternalId: "901" },
			],
			finalLocalNodes: [],
		};

		await client.listSyncBindings({ peerId: "client 1" });
		await client.listSyncBindings({
			peerId: "client-1",
			libraryId: "library-1",
		});
		await client.upsertSyncBinding(binding);
		await client.deleteSyncBinding({ bindingId: "binding/1" });
		await client.previewSyncPlan({
			...preview,
			localNodes: [...preview.localNodes],
		});
		await client.previewSummary({
			request: { ...preview, localNodes: [...preview.localNodes] },
			prepareIfReady: true,
		});
		await client.getSyncPlan({ planId: "plan-1" });
		await client.resolveSyncPlan({
			planId: "plan-1",
			request: { ...resolve, itemResolutions: [...resolve.itemResolutions] },
		});
		await client.applySyncPlan({
			planId: "plan-1",
			request: { confirm: true },
		});
		await client.ackSyncPlan({ planId: "plan-1", request: ack });

		expect(
			requests.map((request) => [
				request.method,
				request.url,
				request.body ? JSON.parse(String(request.body)) : null,
			]),
		).toEqual([
			["GET", "/api/v1/sync/bindings?peerId=client+1", null],
			[
				"GET",
				"/api/v1/sync/bindings?peerId=client-1&libraryId=library-1",
				null,
			],
			["PUT", "/api/v1/sync/bindings", binding],
			["DELETE", "/api/v1/sync/bindings/binding%2F1", null],
			["POST", "/api/v1/sync/preview", preview],
			["POST", "/api/v1/sync/preview/summary?prepareIfReady=true", preview],
			["GET", "/api/v1/sync/plans/plan-1", null],
			["POST", "/api/v1/sync/plans/plan-1/resolve", resolve],
			["POST", "/api/v1/sync/plans/plan-1/apply", { confirm: true }],
			["POST", "/api/v1/sync/plans/plan-1/ack", ack],
		]);
		for (const request of requests) {
			const headers = new Headers(request.headers);
			expect(headers.get("authorization")).toBe("Bearer secret-token");
			expect(headers.get("x-amagi-oidc-source")).toBe("primary");
		}
	});

	it("keeps the code of a refused apply", async () => {
		const client = new AmagiSyncApiClient({
			baseUrl: "https://example.com/",
			bearerToken: "secret-token",
			httpService: createMockHttpService(
				async () =>
					new Response(
						JSON.stringify({ code: "plan_stale", message: "head moved" }),
						{ status: 409 },
					),
			),
		});
		await expect(
			client.applySyncPlan({ planId: "plan-1", request: { confirm: true } }),
		).rejects.toMatchObject({ code: "plan_stale", status: 409 });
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
				peerId: "client-1",
				preferredProfileId: null,
			})
			.catch((reason: unknown) => reason);

		expect(error).toBeInstanceOf(SyncApiError);
		expect(error).toMatchObject({ code: "unauthenticated", status: 401 });
		expect((error as Error).message).toMatch(/Bearer \[redacted\]/u);
		expect((error as Error).message).not.toMatch(/secret-token/u);
	});

	function createMockHttpService(
		request: (options: HttpRequestOptions) => Promise<Response>,
	): HttpService {
		return { request };
	}
});
