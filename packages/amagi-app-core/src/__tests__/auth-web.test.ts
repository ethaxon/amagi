import {
	createEnvironmentForTest,
	createRouterForTest,
	createStorageForTest,
} from "@securitydept/client/test";
import { firstValueFrom } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import { AmagiAuthHost, createAmagiAuthRoutePaths } from "../infra/auth";
import {
	AmagiAuthClient,
	type CreateAmagiAuthClientOptions,
} from "../infra/auth/client";
import { createBrowserStorageRecordStore } from "../infra/auth/webext";
import { createFetchHttpService } from "../infra/http";

const page = "https://app.example.com/options.html#/sync";
const callback =
	page +
	"#securitydept=v1&kind=token_set_backend_oidc_callback&callback_routing_key=default&access_token=callback-at&id_token=callback-idt&refresh_token=callback-rt";

function setup(
	currentUrl = page,
	persistentStorage = createStorageForTest(),
	overrides: Partial<CreateAmagiAuthClientOptions> = {},
) {
	const router = createRouterForTest({ currentUrl });
	const client = new AmagiAuthClient({
		host: AmagiAuthHost.Test,
		baseUrl: "https://auth.example.com",
		environment: createEnvironmentForTest({ router, persistentStorage }),
		httpService: createFetchHttpService(),
		...overrides,
	});
	return { client, router };
}

describe("amagi auth client", () => {
	it("uses default source-aware route paths", () => {
		expect(createAmagiAuthRoutePaths({})).toEqual({
			loginPath: "/api/auth/token-set/oidc/source/default/start",
			callbackPath: "/auth/token-set/oidc/source/default/callback",
			refreshPath: "/api/auth/token-set/oidc/source/default/refresh",
			metadataRedeemPath:
				"/api/auth/token-set/oidc/source/default/metadata/redeem",
			userInfoPath: "/api/auth/token-set/oidc/source/default/user-info",
		});
	});

	it("restores an empty session and projects the SDK authentication decision", async () => {
		const { client } = setup();
		expect(await firstValueFrom(client.syncSettled$)).toBe(false);
		await expect(client.ensureReady()).resolves.toBeNull();
		expect(await firstValueFrom(client.syncSettled$)).toBe(true);
		expect(await firstValueFrom(client.isAuthenticated$)).toBe(false);
		expect(await firstValueFrom(client.authorizationHeader$)).toBeNull();
		client.dispose();
	});

	it("consumes only the matching callback, preserves the hash route, and shares the session with a fresh client", async () => {
		const store = createStorageForTest();
		const { client: other, router: otherRouter } = setup(callback, store, {
			oidcSource: "other",
		});
		await expect(other.ensureReady()).resolves.toBeNull();
		expect(otherRouter.navigations).toHaveLength(0);
		const { client, router } = setup(callback, store);
		expect((await client.ensureReady())?.tokens.idToken).toBe("callback-idt");
		expect(router.currentUrl()?.toString()).toBe(page);
		expect(await firstValueFrom(client.isAuthenticated$)).toBe(true);
		client.dispose();
		const { client: background } = setup(page, store);
		await expect(background.ensureAuthorizationHeader()).resolves.toBe(
			"Bearer callback-at",
		);
		await background.logout();
		expect(await firstValueFrom(background.isAuthenticated$)).toBe(false);
		expect(await firstValueFrom(background.snapshot$)).toBeNull();
		const { client: restored } = setup(page, store);
		await expect(restored.ensureReady()).resolves.toBeNull();
		other.dispose();
		restored.dispose();
		background.dispose();
	});

	it("routes login by source and prefers an explicit return URI over the host default", async () => {
		const defaultUri = "chrome-extension://example/options.html";
		const { client, router } = setup(page, undefined, {
			defaultPostAuthRedirectUri: defaultUri,
			oidcSource: "work",
		});
		expect(
			new URL(client.createLoginUrl()).searchParams.get(
				"post_auth_redirect_uri",
			),
		).toBe(defaultUri);
		await client.login({ postAuthRedirectUri: page });
		const url = new URL(String(router.navigations[0]?.url));
		expect(url.searchParams.get("callback_routing_key")).toBe("work");
		expect(url.searchParams.get("post_auth_redirect_uri")).toBe(page);
		expect(await firstValueFrom(client.loginInFlight$)).toBe(true);
		client.dispose();
		const { client: current } = setup();
		expect(
			new URL(current.createLoginUrl()).searchParams.get(
				"post_auth_redirect_uri",
			),
		).toBe(page);
		current.dispose();
	});

	it("loads Amagi's bound principal with the SDK bearer and ID token", async () => {
		const request = vi.fn<typeof fetch>(async (_url, init) => {
			expect(new Headers(init?.headers).get("authorization")).toBe(
				"Bearer callback-at",
			);
			expect(JSON.parse(String(init?.body))).toEqual({
				id_token: "callback-idt",
			});
			return Response.json({
				source: "default",
				user_info: { subject: "user-1" },
				principal_resolution: { status: "resolved" },
			});
		});
		const { client } = setup(callback, undefined, {
			httpService: createFetchHttpService({ fetchImpl: request }),
		});
		await expect(
			Promise.all([
				client.ensureBoundAuthorizationHeader(),
				client.ensureBoundAuthorizationHeader(),
			]),
		).resolves.toEqual(["Bearer callback-at", "Bearer callback-at"]);
		expect(request).toHaveBeenCalledOnce();
		client.dispose();
	});

	it("withholds the bearer for an unresolved binding and retries on the next request", async () => {
		const request = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(
				Response.json({
					source: "default",
					user_info: {},
					principal_resolution: { status: "unresolved" },
				}),
			)
			.mockResolvedValueOnce(
				Response.json({
					source: "default",
					user_info: {},
					principal_resolution: { status: "resolved" },
				}),
			);
		const { client } = setup(callback, undefined, {
			httpService: createFetchHttpService({ fetchImpl: request }),
		});
		await expect(client.ensureBoundAuthorizationHeader()).rejects.toThrow(
			"could not be bound",
		);
		await expect(client.ensureBoundAuthorizationHeader()).resolves.toBe(
			"Bearer callback-at",
		);
		await client.logout();
		await expect(client.ensureBoundAuthorizationHeader()).resolves.toBeNull();
		expect(request).toHaveBeenCalledTimes(2);
		client.dispose();
	});

	it("adapts browser storage into a record store with take semantics", async () => {
		const bucket: Record<string, unknown> = {};
		const recordStore = createBrowserStorageRecordStore({
			storageArea: {
				async get(key) {
					if (typeof key === "string") {
						return { [key]: bucket[key] };
					}
					return bucket;
				},
				async set(items) {
					Object.assign(bucket, items);
				},
				async remove(keys) {
					for (const key of Array.isArray(keys) ? keys : [keys]) {
						delete bucket[key];
					}
				},
			},
			prefix: "ext:",
		});

		await recordStore.set("auth", "token");
		expect(await recordStore.get("auth")).toBe("token");
		expect(await recordStore.take?.("auth")).toBe("token");
		expect(await recordStore.get("auth")).toBeNull();
	});
});
