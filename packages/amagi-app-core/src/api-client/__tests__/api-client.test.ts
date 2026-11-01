import { describe, expect, it, vi } from "vitest";
import { createDefaultAuthHttpInterceptor } from "../../auth/http-interceptor";
import {
	createFetchHttpService,
	type HttpRequestOptions,
	type HttpService,
} from "../../http";
import { emptyClientSettings } from "../../settings";
import { AppCoreApiClient, createAppCoreApiClientFactory } from "../client";
import type { AppCoreBatchNodesAction } from "../contract";

function clientFor(httpService: HttpService) {
	return new AppCoreApiClient({
		vaultContext: () => "test-context",
		apiBaseUrl: "http://127.0.0.1:7800",
		oidcSource: "default",
		httpService,
	});
}
describe("AppCoreApiClient", () => {
	it("keeps vault context on private operations and explicit cross-library reads", async () => {
		const calls: Array<[string, string | null]> = [];
		const client = clientFor({
			async request(input) {
				calls.push([
					String(input.url),
					new Headers(input.headers).get("x-amagi-vault-context"),
				]);
				return Response.json({});
			},
		});
		await client.getLibraryTree("a");
		await client.vaultLibraries.getLibraryTree("a");
		await client.vaultLibraries.getNode("n");
		await client.searchBookmarks({ includeVault: true });
		expect(calls).toEqual([
			["/api/v1/libraries/a/tree", null],
			["/api/v1/vault/libraries/a/tree", "test-context"],
			["/api/v1/vault/nodes/n", "test-context"],
			["/api/v1/search?includeVault=true", "test-context"],
		]);
	});
	it("asks the server to look up a page and keeps its refusal codes", async () => {
		const calls: HttpRequestOptions[] = [];
		let refusal: string | null = null;
		const client = clientFor({
			request: async (request) => {
				calls.push(request);
				return refusal
					? new Response(
							JSON.stringify({ code: refusal, message: "no", source: null }),
							{ status: 403 },
						)
					: new Response(JSON.stringify({ fetched: { pageTitle: "Page" } }));
			},
		});
		await expect(
			client.enrichNode("node-1", {
				overwriteDescription: false,
				fetchFavicon: true,
			}),
		).resolves.toMatchObject({ fetched: { pageTitle: "Page" } });
		await client.enrichNode("node-1");
		expect(calls.map((call) => [call.method, call.url, call.body])).toEqual([
			[
				"POST",
				"/api/v1/nodes/node-1/enrich",
				'{"overwriteDescription":false,"fetchFavicon":true}',
			],
			["POST", "/api/v1/nodes/node-1/enrich", "{}"],
		]);
		refusal = "vault_enrichment_disabled";
		await expect(client.enrichNode("node-1")).rejects.toMatchObject({
			code: "vault_enrichment_disabled",
		});
	});

	it("issues native resource grants and reads Vault config on demand with Bearer headers", async () => {
		const sent: Array<{ url: string; init?: RequestInit }> = [];
		let response = () =>
			new Response(
				JSON.stringify({
					grant: '{"v":2,"i64":"e30","c":[],"s64":"AAAA"}',
					issuedAt: "2026-01-01T00:00:00Z",
					expiresAt: "2026-01-01T01:00:00Z",
					childTtlSeconds: 300,
				}),
				{ headers: { "content-type": "application/json" } },
			);
		const httpService = createFetchHttpService({
			fetchImpl: async (url, init) => {
				sent.push({ url: String(url), init });
				return response();
			},
			interceptors: [
				createDefaultAuthHttpInterceptor({
					settingsService: {
						whenSettingsReady: async () => ({
							...emptyClientSettings,
							apiBaseUrl: "http://127.0.0.1:7800",
						}),
					},
					authService: {
						whenUsableAuthorizationHeaderReady: async () => "Bearer secret",
					},
				}),
			],
		});
		const client = clientFor(httpService);
		const grant = await client.issueResourceGrant();
		expect(grant.childTtlSeconds).toBe(300);
		expect(sent[0]?.url).toBe(
			"http://127.0.0.1:7800/api/v1/auth/resource-grants",
		);
		expect(sent[0]?.init?.method).toBe("POST");
		expect(sent[0]?.init?.body).toBe("{}");
		const headers = new Headers(sent[0]?.init?.headers);
		expect(headers.get("authorization")).toBe("Bearer secret");
		expect(headers.get("x-amagi-oidc-source")).toBe("default");

		response = () =>
			new Response(
				JSON.stringify({
					origin: "http://localhost:4174",
					rpId: "localhost",
					rpName: "Amagi",
					callerOriginAllowed: true,
					unlockTtlSeconds: 900,
				}),
				{ headers: { "content-type": "application/json" } },
			);
		const vaultConfig = await client.getVaultConfig();
		expect(vaultConfig.origin).toBe("http://localhost:4174");
		expect(vaultConfig.callerOriginAllowed).toBe(true);
		expect(sent[1]?.url).toBe("http://127.0.0.1:7800/api/v1/vault/config");

		response = () => new Response("down", { status: 503 });
		await expect(client.issueResourceGrant()).rejects.toMatchObject({
			message: "down",
			status: 503,
		});
	});

	it("sends the step-up token as a header when deleting a passkey", async () => {
		const requests: HttpRequestOptions[] = [];
		const client = clientFor({
			request: async (request) => {
				requests.push(request);
				return new Response(JSON.stringify({ deleted: true, id: "x" }), {
					status: 200,
				});
			},
		});
		await client.deleteWebAuthnCredential("x", { stepUpToken: "token-1" });
		expect(requests).toHaveLength(1);
		expect(requests[0].method).toBe("DELETE");
		expect(requests[0].url).toBe("/api/v1/auth/webauthn/credentials/x");
		expect(requests[0].body).toBeUndefined();
		expect(requests[0].headers).toMatchObject({
			"X-Amagi-Step-Up-Token": "token-1",
			"x-amagi-oidc-source": "default",
		});
	});

	it("maps origin-aware passkey listing and TOTP endpoints", async () => {
		const calls: Array<{
			method: string | undefined;
			url: string | URL;
			body: unknown;
			stepUpHeader: string | null;
		}> = [];
		const client = clientFor({
			request: async (request) => {
				calls.push({
					method: request.method,
					url: request.url,
					body: request.body ? JSON.parse(String(request.body)) : null,
					stepUpHeader: new Headers(request.headers).get(
						"X-Amagi-Step-Up-Token",
					),
				});
				return new Response(JSON.stringify({}), { status: 200 });
			},
		});

		await client.listWebAuthnCredentials({
			origin: "https://alt.example.com",
		});
		await client.getVaultConfig({ origin: "https://alt.example.com" });
		await client.getTotpStatus();
		await client.startTotpSetup({ stepUpToken: "step-1" });
		await client.finishTotpSetup({ setupId: "setup-1", code: "123456" });
		await client.totpStepUp({ recoveryCode: "AAAA-BBBB-CCCC" });
		await client.regenerateTotpRecoveryCodes({ stepUpToken: "step-2" });
		await client.disableTotp({ stepUpToken: "step-3" });
		await client.unlockVaultWithTotp({
			libraryId: "vault",
			input: { code: "654321" },
		});

		expect(calls).toEqual([
			{
				method: "GET",
				url: "/api/v1/auth/webauthn/credentials?origin=https%3A%2F%2Falt.example.com",
				body: null,
				stepUpHeader: null,
			},
			{
				method: "GET",
				url: "/api/v1/vault/config?origin=https%3A%2F%2Falt.example.com",
				body: null,
				stepUpHeader: null,
			},
			{
				method: "GET",
				url: "/api/v1/auth/totp/status",
				body: null,
				stepUpHeader: null,
			},
			{
				method: "POST",
				url: "/api/v1/auth/totp/setup/start",
				body: { stepUpToken: "step-1" },
				stepUpHeader: null,
			},
			{
				method: "POST",
				url: "/api/v1/auth/totp/setup/finish",
				body: { setupId: "setup-1", code: "123456" },
				stepUpHeader: null,
			},
			{
				method: "POST",
				url: "/api/v1/auth/totp/step-up",
				body: { recoveryCode: "AAAA-BBBB-CCCC" },
				stepUpHeader: null,
			},
			{
				method: "POST",
				url: "/api/v1/auth/totp/recovery-codes/regenerate",
				body: {},
				stepUpHeader: "step-2",
			},
			{
				method: "DELETE",
				url: "/api/v1/auth/totp",
				body: null,
				stepUpHeader: "step-3",
			},
			{
				method: "POST",
				url: "/api/v1/vault/libraries/vault/unlock/totp",
				body: { code: "654321" },
				stepUpHeader: null,
			},
		]);
	});

	it("addresses individual nodes and sends their mutations to the same server", async () => {
		const { client, calls } = recordRequests();
		await client.getNode("a/b");
		await client.updateNode({ nodeId: "a/b", input: { title: "New title" } });
		await client.moveNode({ nodeId: "a/b", input: { parentId: "folder" } });
		await client.deleteNode({ nodeId: "a/b", input: { recursive: true } });
		expect(calls).toEqual([
			{ method: "GET", url: "/api/v1/nodes/a%2Fb", body: undefined },
			{
				method: "PATCH",
				url: "/api/v1/nodes/a%2Fb",
				body: { title: "New title" },
			},
			{
				method: "POST",
				url: "/api/v1/nodes/a%2Fb/move",
				body: { parentId: "folder" },
			},
			{
				method: "POST",
				url: "/api/v1/nodes/a%2Fb/delete",
				body: { recursive: true },
			},
		]);
	});
	it("maps library, profile, batch, restore, and duplicate requests", async () => {
		const calls: unknown[] = [];
		const client = clientFor({
			request: async (request) => {
				calls.push([
					request.method,
					request.url,
					request.body ? JSON.parse(String(request.body)) : null,
				]);
				return new Response(JSON.stringify({}), { status: 200 });
			},
		});
		const actions: AppCoreBatchNodesAction[] = [
			{ type: "move", parentId: "folder" },
			{ type: "delete", recursive: true },
			{ type: "restore", recursive: false },
			{ type: "add_tags", tags: ["rust"] },
			{ type: "remove_tags", tags: ["old"] },
			{ type: "set_starred", starred: true },
		];
		const merge = {
			keepNodeId: "keep",
			removeNodeIds: ["copy"],
			mergeMeta: true,
		};
		await client.updateLibrary("library", { name: "Work" });
		await client.deleteLibrary("library");
		await client.deleteSyncProfile("profile");
		await client.restoreNode("node");
		await client.restoreNode("node", { recursive: true });
		for (const action of actions) {
			await client.batchNodes({
				libraryId: "library",
				nodeIds: ["a", "b"],
				action,
			});
		}
		await client.listLibraryDuplicates("library");
		await client.mergeLibraryDuplicates("library", merge);
		const api = "/api/v1";
		expect(calls).toEqual([
			["PATCH", `${api}/libraries/library`, { name: "Work" }],
			["DELETE", `${api}/libraries/library`, null],
			["DELETE", `${api}/sync-profiles/profile`, null],
			["POST", `${api}/nodes/node/restore`, { recursive: false }],
			["POST", `${api}/nodes/node/restore`, { recursive: true }],
			...actions.map((action) => [
				"POST",
				`${api}/nodes/batch`,
				{ libraryId: "library", nodeIds: ["a", "b"], action },
			]),
			["GET", `${api}/libraries/library/duplicates`, null],
			["POST", `${api}/libraries/library/duplicates/merge`, merge],
		]);
	});

	it("maps scheduled profiles, simulations, and executed resolutions", async () => {
		const calls: unknown[] = [];
		const client = clientFor({
			request: async (request) => {
				calls.push([
					request.method,
					request.url,
					request.body ? JSON.parse(String(request.body)) : null,
				]);
				return new Response(JSON.stringify({}), { status: 200 });
			},
		});
		await client.createSyncProfile({
			name: "Laptop",
			mode: "scheduled",
			scheduleIntervalMinutes: 30,
			defaultDirection: "bidirectional",
			conflictPolicy: "manual",
		});
		await client.updateSyncProfile({
			profileId: "profile",
			input: { mode: "manual", scheduleIntervalMinutes: null },
		});
		await client.simulateSyncProfile("profile", { libraryId: "library" });
		await client.simulateSyncProfile("profile", {
			libraryId: "library",
			peerId: "client",
		});
		await client.resolveConflict({
			conflictId: "conflict",
			input: { resolution: "duplicate_both", execute: true },
		});
		const api = "/api/v1";
		expect(calls).toEqual([
			[
				"POST",
				`${api}/sync-profiles`,
				{
					name: "Laptop",
					mode: "scheduled",
					scheduleIntervalMinutes: 30,
					defaultDirection: "bidirectional",
					conflictPolicy: "manual",
				},
			],
			[
				"PATCH",
				`${api}/sync-profiles/profile`,
				{ mode: "manual", scheduleIntervalMinutes: null },
			],
			[
				"POST",
				`${api}/sync-profiles/profile/simulate`,
				{ libraryId: "library" },
			],
			[
				"POST",
				`${api}/sync-profiles/profile/simulate`,
				{ libraryId: "library", peerId: "client" },
			],
			[
				"POST",
				`${api}/conflicts/conflict/resolve`,
				{ resolution: "duplicate_both", execute: true },
			],
		]);
	});

	it("calls the spokes, sync peers, and conflicts endpoints", async () => {
		const { client, calls } = recordRequests();

		await client.listSpokes();
		await client.listSyncPeers();
		await client.listConflicts();
		await client.listConflicts({
			state: "resolved",
			libraryId: "library-1",
			peerId: "client",
		});
		await client.resolveConflict({
			conflictId: "conflict-1",
			input: { resolution: "keep_server", note: "fine" },
		});

		expect(calls).toEqual([
			{ method: "GET", url: "/api/v1/spokes", body: undefined },
			{
				method: "GET",
				url: "/api/v1/sync-peers",
				body: undefined,
			},
			{ method: "GET", url: "/api/v1/conflicts", body: undefined },
			{
				method: "GET",
				url: "/api/v1/conflicts?state=resolved&libraryId=library-1&peerId=client",
				body: undefined,
			},
			{
				method: "POST",
				url: "/api/v1/conflicts/conflict-1/resolve",
				body: { resolution: "keep_server", note: "fine" },
			},
		]);
	});

	it("lists sync previews with their optional filters", async () => {
		const urls: string[] = [];
		const item = { id: "preview-1" };
		const client = clientFor({
			request: async (request) => {
				urls.push(`${request.method} ${request.url}`);
				return new Response(JSON.stringify([item]), { status: 200 });
			},
		});

		await expect(client.listSyncPreviews()).resolves.toEqual([item]);
		await client.listSyncPreviews({
			libraryId: "library-1",
			peerId: "client-1",
			limit: 15,
		});
		expect(urls).toEqual([
			"GET /api/v1/sync-previews",
			"GET /api/v1/sync-previews?libraryId=library-1&peerId=client-1&limit=15",
		]);
	});

	it("updates metadata, searches, and lists audit events", async () => {
		const { client, calls } = recordRequests();

		await client.updateNodeMeta({
			nodeId: "node-1",
			input: { description: "", tags: ["rust"], starred: true },
		});
		await client.searchBookmarks();
		await client.searchBookmarks({
			q: "rust 書籤",
			libraryId: "library-1",
			tags: ["rust", "systems"],
			starred: true,
			limit: 50,
			cursor: "50",
		});
		await client.listAuditEvents();
		await client.listAuditEvents({
			eventType: "sync.apply",
			libraryId: "library-1",
			peerId: "client-1",
			limit: 30,
		});

		expect(calls).toEqual([
			{
				method: "PATCH",
				url: "/api/v1/nodes/node-1/meta",
				body: { description: "", tags: ["rust"], starred: true },
			},
			{ method: "GET", url: "/api/v1/search", body: undefined },
			{
				method: "GET",
				url: "/api/v1/search?q=rust+%E6%9B%B8%E7%B1%A4&libraryId=library-1&tags=rust%2Csystems&starred=true&limit=50&cursor=50",
				body: undefined,
			},
			{ method: "GET", url: "/api/v1/audit-events", body: undefined },
			{
				method: "GET",
				url: "/api/v1/audit-events?eventType=sync.apply&libraryId=library-1&peerId=client-1&limit=30",
				body: undefined,
			},
		]);
	});

	it("maps passkeys and vaults onto their endpoints", async () => {
		const calls: unknown[] = [];
		const client = clientFor({
			request: async (request) => {
				expect(request.headers).toMatchObject({
					"x-amagi-oidc-source": "default",
				});
				calls.push([
					request.method,
					request.url,
					request.body ? JSON.parse(String(request.body)) : null,
				]);
				return new Response(JSON.stringify({}), { status: 200 });
			},
		});
		const registration = {
			id: "AQ",
			rawId: "AQ",
			type: "public-key",
			response: {
				attestationObject: "Ag",
				clientDataJSON: "Aw",
				transports: ["internal"],
			},
			clientExtensionResults: {},
		};
		const assertion = {
			id: "AQ",
			rawId: "AQ",
			type: "public-key",
			response: {
				authenticatorData: "Ag",
				clientDataJSON: "Aw",
				signature: "BA",
				userHandle: null,
			},
			clientExtensionResults: {},
		};

		await client.listWebAuthnCredentials();
		await client.startWebAuthnRegistration({ nickname: "Laptop" });
		await client.finishWebAuthnRegistration({
			challengeId: "challenge",
			nickname: "Laptop",
			credential: registration,
		});
		await client.deleteWebAuthnCredential("credential", {
			stepUpToken: "token",
		});
		await client.listVaultLibraries();
		await client.createVaultLibrary({ name: "Private" });
		await client.startVaultUnlock("vault");
		await client.finishVaultUnlock({
			libraryId: "vault",
			input: { challengeId: "challenge", credential: assertion },
		});
		await client.lockVaultLibrary("vault");
		await client.startWebAuthnStepUp();
		await client.finishWebAuthnStepUp({
			challengeId: "challenge",
			credential: assertion,
		});
		await client.startWebAuthnRegistration({ stepUpToken: "token" });
		await client.searchBookmarks({ q: "rust", includeVault: true });

		const webauthn = "/api/v1/auth/webauthn";
		const vault = "/api/v1/vault/libraries";
		expect(calls).toEqual([
			["GET", `${webauthn}/credentials`, null],
			["POST", `${webauthn}/register/start`, { nickname: "Laptop" }],
			[
				"POST",
				`${webauthn}/register/finish`,
				{
					challengeId: "challenge",
					nickname: "Laptop",
					credential: registration,
				},
			],
			["DELETE", `${webauthn}/credentials/credential`, null],
			["GET", vault, null],
			["POST", vault, { name: "Private" }],
			["POST", `${vault}/vault/unlock/start`, {}],
			[
				"POST",
				`${vault}/vault/unlock/finish`,
				{ challengeId: "challenge", credential: assertion },
			],
			["POST", `${vault}/vault/lock`, {}],
			["POST", `${webauthn}/step-up/start`, {}],
			[
				"POST",
				`${webauthn}/step-up/finish`,
				{ challengeId: "challenge", credential: assertion },
			],
			["POST", `${webauthn}/register/start`, { stepUpToken: "token" }],
			["GET", "/api/v1/search?q=rust&includeVault=true", null],
		]);
	});

	it("captures pages with lookup, inline metadata, and batches", async () => {
		const calls: unknown[] = [];
		const client = clientFor({
			request: async (request) => {
				calls.push([
					request.method,
					request.url,
					request.body ? JSON.parse(String(request.body)) : null,
				]);
				return new Response(JSON.stringify({}), { status: 200 });
			},
		});
		const node = {
			parentId: "root",
			nodeType: "bookmark" as const,
			title: "Rust",
			url: "https://www.rust-lang.org/",
			meta: { tags: ["rust"], starred: true },
		};
		const batch = {
			parentId: "root",
			folderTitle: "Session",
			skipDuplicateUrls: true,
			items: [{ title: "Rust", url: "https://www.rust-lang.org/" }],
		};
		await client.lookupNodesByUrl({ url: "https://a.example/?q=1&r=書" });
		await client.lookupNodesByUrl({
			url: "https://a.example/",
			libraryId: "library",
			includeVault: true,
		});
		await client.createNode({ libraryId: "library", input: node });
		await client.batchCreateNodes({ libraryId: "library", input: batch });
		const api = "/api/v1";
		expect(calls).toEqual([
			[
				"GET",
				`${api}/nodes/lookup?url=https%3A%2F%2Fa.example%2F%3Fq%3D1%26r%3D%E6%9B%B8`,
				null,
			],
			[
				"GET",
				`${api}/nodes/lookup?url=https%3A%2F%2Fa.example%2F&libraryId=library&includeVault=true`,
				null,
			],
			["POST", `${api}/libraries/library/nodes`, node],
			["POST", `${api}/libraries/library/nodes/batch-create`, batch],
		]);
	});

	it("preserves a server error code even when the source is absent", async () => {
		const client = clientFor({
			request: async () =>
				Response.json(
					{
						code: "unauthenticated",
						message: "missing binding",
					},
					{ status: 401 },
				),
		});
		await expect(client.listSyncProfiles()).rejects.toMatchObject({
			name: "AppCoreApiError",
			code: "unauthenticated",
			message: "missing binding",
			status: 401,
			source: null,
		});
	});

	it("preserves the HTTP status and message of a plain-text proxy error", async () => {
		const client = clientFor({
			request: async () =>
				new Response("upstream unavailable", { status: 503 }),
		});
		await expect(client.listLibraries()).rejects.toMatchObject({
			name: "AppCoreApiError",
			code: "http_error",
			message: "upstream unavailable",
			status: 503,
		});
	});

	it("rejects invalid API base URL before sending requests", async () => {
		const request = vi.fn();

		expect(
			() =>
				new AppCoreApiClient({
					vaultContext: () => "test-context",
					apiBaseUrl: "http://example.com:7800",
					oidcSource: "default",
					httpService: { request } satisfies HttpService,
				}),
		).toThrow(
			"API Base URL must use https://, http://localhost, or http://127.0.0.1.",
		);
		expect(request).not.toHaveBeenCalled();
	});
	it("creates a client only with a selected source and usable authorization", () => {
		const factory = createAppCoreApiClientFactory({
			httpService: { request: vi.fn() },
			vaultContext: () => "test-context",
		});
		const ready = {
			apiBaseUrl: "https://amagi.example",
			selectedAuthSource: "default",
			hasAuthorization: true,
		};
		expect(factory(ready)).toBeInstanceOf(AppCoreApiClient);
		expect(factory({ ...ready, selectedAuthSource: null })).toBeNull();
		expect(factory({ ...ready, hasAuthorization: false })).toBeNull();
	});

	function recordRequests() {
		const calls: { method?: string; url: string; body: unknown }[] = [];
		const client = clientFor({
			async request(request) {
				calls.push({
					method: request.method,
					url: String(request.url),
					body: request.body ? JSON.parse(String(request.body)) : undefined,
				});
				return Response.json({});
			},
		});
		return { client, calls };
	}
});
