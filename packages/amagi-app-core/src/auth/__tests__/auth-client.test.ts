// @vitest-environment happy-dom

import { ResourceStatus } from "@securitydept/client";
import {
	createEnvironmentForTest,
	createRouterForTest,
	createStorageForTest,
} from "@securitydept/client/test";
import { firstValueFrom } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import { createFetchHttpService, fetchForWeb } from "../../http";
import { ClientApp, loadInstallationForWeb } from "../../installation";
import { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "../../settings/client-settings";
import { createMemoryStorageArea } from "../../storage";
import { AmagiAuthClient, type CreateAmagiAuthClientOptions } from "../client";
import { createAmagiAuthEnvironmentForWeb } from "../web-environment";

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
		loadInstallation: loadInstallationForWeb,
		instanceStorage: createMemoryStorageArea(),
		clientApp: ClientApp.Dashboard,
		baseUrl: "https://auth.example.com",
		environment: createEnvironmentForTest({ router, persistentStorage }),
		httpService: createFetchHttpService({ fetchImpl: fetchForWeb }),
		...overrides,
	});
	return { client, router };
}

describe("amagi auth client", () => {
	it("restores an empty session and exposes the native SDK resource signals", async () => {
		const { client: ownedClient } = setup();
		using client = ownedClient;
		expect(client.authSnapshot.get().status).toBe(ResourceStatus.Idle);
		await expect(client.start()).resolves.toBeNull();
		expect(client.authSnapshot.get().status).toBe(ResourceStatus.Resolved);
		await expect(client.authResource.whenValue()).resolves.toBeNull();
		await expect(client.isAuthenticated.whenValue()).resolves.toBe(false);
		await expect(
			client.authorizationHeaderValue.whenValue(),
		).resolves.toBeUndefined();
	});

	it("consumes only the matching callback, preserves the hash route, and shares the session with a fresh auto-started client", async () => {
		const store = createStorageForTest();
		const otherSetup = setup(callback, store, {
			oidcSource: "other",
			autoStart: true,
		});
		using other = otherSetup.client;
		await expect(other.authResource.whenValue()).resolves.toBeNull();
		expect(otherSetup.router.navigations).toHaveLength(0);
		{
			const firstSetup = setup(callback, store, { autoStart: true });
			using client = firstSetup.client;
			expect((await client.authResource.whenValue())?.tokens.idToken).toBe(
				"callback-idt",
			);
			expect(firstSetup.router.currentUrl()?.toString()).toBe(page);
			await expect(client.isAuthenticated.whenValue()).resolves.toBe(true);
		}
		using background = setup(page, store, { autoStart: true }).client;
		await expect(background.authorizationHeaderValue.whenValue()).resolves.toBe(
			"Bearer callback-at",
		);
		await background.logout();
		await expect(background.isAuthenticated.whenValue()).resolves.toBe(false);
		await expect(background.authResource.whenValue()).resolves.toBeNull();
		using restored = setup(page, store, { autoStart: true }).client;
		await expect(restored.authResource.whenValue()).resolves.toBeNull();
	});

	it("routes login by source and prefers an explicit return URI over the host default", async () => {
		const defaultUri = "chrome-extension://example/options.html";
		{
			const workSetup = setup(page, undefined, {
				defaultPostAuthRedirectUri: defaultUri,
				oidcSource: "work",
			});
			using client = workSetup.client;
			expect(
				new URL(client.authorizeUrl()).searchParams.get(
					"post_auth_redirect_uri",
				),
			).toBe(defaultUri);
			await client.login({ postAuthRedirectUri: page });
			const url = new URL(String(workSetup.router.navigations[0]?.url));
			expect(url.searchParams.get("callback_routing_key")).toBe("work");
			expect(url.searchParams.get("post_auth_redirect_uri")).toBe(page);
			expect(await firstValueFrom(client.loginInFlight$)).toBe(true);
		}
		using current = setup().client;
		expect(
			new URL(current.authorizeUrl()).searchParams.get(
				"post_auth_redirect_uri",
			),
		).toBe(page);
	});

	it("loads Amagi's bound principal with the SDK bearer and ID token", async () => {
		const request = vi.fn<typeof fetch>(async (_url, init) => {
			expect(new Headers(init?.headers).get("authorization")).toBe(
				"Bearer callback-at",
			);
			expect(JSON.parse(String(init?.body))).toEqual({
				id_token: "callback-idt",
				spoke: {
					clientApp: ClientApp.Dashboard,
					installationId: expect.stringMatching(/^[a-f0-9-]{36}$/),
					displayAlias: null,
				},
			});
			return Response.json({
				source: "default",
				subject: "user-1",
				principal_resolution: { status: "resolved" },
			});
		});
		using client = setup(callback, undefined, {
			httpService: createFetchHttpService({ fetchImpl: request }),
		}).client;
		await expect(
			Promise.all([
				client.ensureBoundAuthorizationHeader(),
				client.ensureBoundAuthorizationHeader(),
			]),
		).resolves.toEqual(["Bearer callback-at", "Bearer callback-at"]);
		expect(request).toHaveBeenCalledOnce();
	});

	it("uses the SDK user-info fallback and withholds the bearer for a different bound subject", async () => {
		const info = {
			subject: "alice",
			display_name: "Alice",
			source: "default",
			principal_resolution: { status: "resolved" },
		};
		using client = setup(callback, undefined, {
			environment: createEnvironmentForTest({
				router: createRouterForTest({ currentUrl: callback }),
				transport: {
					execute: async () => ({ status: 200, headers: {}, body: info }),
				},
			}),
			httpService: createFetchHttpService({
				fetchImpl: async () => Response.json({ ...info, subject: "bob" }),
			}),
		}).client;
		await client.start();
		expect(
			(await client.authResource.whenValue())?.metadata.principal?.subject,
		).toBe("alice");
		await expect(client.ensureBoundAuthorizationHeader()).rejects.toThrow(
			"does not match",
		);
	});
	it("uses the local alias at sign-in and clears it without changing installations", async () => {
		const instanceStorage = createMemoryStorageArea();
		await instanceStorage.setJson(APP_CORE_CLIENT_SETTINGS_STORAGE_KEY, {
			spokeAlias: "  Desk  ",
		});
		const observations: Record<string, unknown>[] = [];
		using client = setup(callback, undefined, {
			instanceStorage,
			httpService: createFetchHttpService({
				fetchImpl: async (_url, init) => {
					observations.push(JSON.parse(String(init?.body)).spoke);
					return Response.json({
						source: "default",
						subject: "user-1",
						principal_resolution: { status: "resolved" },
					});
				},
			}),
		}).client;
		await client.ensureBoundAuthorizationHeader();
		await client.loadBoundUserInfo({ spokeAlias: "" });
		expect(observations[0]).toMatchObject({ displayAlias: "Desk" });
		expect(observations[1]).toEqual({ ...observations[0], displayAlias: null });
	});

	it("withholds the bearer for an unresolved binding and retries on the next request", async () => {
		const request = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(
				Response.json({
					source: "default",
					subject: "user-1",
					principal_resolution: { status: "unresolved" },
				}),
			)
			.mockResolvedValueOnce(
				Response.json({
					source: "default",
					subject: "user-1",
					principal_resolution: { status: "resolved" },
				}),
			);
		using client = setup(callback, undefined, {
			httpService: createFetchHttpService({ fetchImpl: request }),
		}).client;
		await expect(client.ensureBoundAuthorizationHeader()).rejects.toThrow(
			"could not be bound",
		);
		await expect(client.ensureBoundAuthorizationHeader()).resolves.toBe(
			"Bearer callback-at",
		);
		await client.logout();
		await expect(client.ensureBoundAuthorizationHeader()).resolves.toBeNull();
		expect(request).toHaveBeenCalledTimes(2);
	});

	it("delegates external auth redirects to openExternalUrl while keeping currentUrl readable", async () => {
		const opened: string[] = [];
		const environment = createAmagiAuthEnvironmentForWeb({
			persistentStorage: createStorageForTest(),
			sessionStorage: createStorageForTest(),
			openExternalUrl: async (url) => {
				opened.push(url);
			},
		});
		using client = new AmagiAuthClient({
			baseUrl: "http://localhost:7800",
			oidcSource: "work",
			loadInstallation: loadInstallationForWeb,
			instanceStorage: createMemoryStorageArea(),
			clientApp: ClientApp.Extension,
			defaultPostAuthRedirectUri: "chrome-extension://example/options.html",
			environment,
			httpService: createFetchHttpService({
				fetchImpl: vi.fn<typeof fetch>(),
			}),
		});

		await client.login();
		expect(opened).toHaveLength(1);
		const target = new URL(opened[0] ?? "");
		expect(target.origin).toBe("http://localhost:7800");
		expect(target.pathname).toBe(
			"/api/v1/auth/token-set/oidc/source/work/start",
		);
		expect(target.searchParams.get("post_auth_redirect_uri")).toBe(
			"chrome-extension://example/options.html",
		);
		expect(target.searchParams.get("callback_routing_key")).toBe("work");
	});

	it("keeps the session when transient failures mention authentication errors", async () => {
		const request = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(
				Response.json(
					{
						code: "upstream_unavailable",
						message: "Refresh failed while checking invalid_token responses.",
					},
					{ status: 503 },
				),
			)
			.mockResolvedValueOnce(
				Response.json({
					source: "default",
					subject: "user-1",
					principal_resolution: { status: "resolved" },
				}),
			);
		using client = setup(callback, undefined, {
			httpService: createFetchHttpService({ fetchImpl: request }),
		}).client;
		await expect(client.ensureBoundAuthorizationHeader()).rejects.toMatchObject(
			{ code: "upstream_unavailable" },
		);
		await expect(client.ensureBoundAuthorizationHeader()).resolves.toBe(
			"Bearer callback-at",
		);
	});

	it.each([
		{ status: 401, code: "access_denied" },
		{ status: 400, code: "oidc_invalid_response" },
	])("expires a stale session on $status ($code) regardless of the message", async ({
		status,
		code,
	}) => {
		const callback =
			"http://localhost:4174/auth/callback#securitydept=v1&kind=token_set_backend_oidc_callback&callback_routing_key=default&access_token=stale-at&id_token=stale-id";
		const request = vi
			.fn<typeof fetch>()
			.mockResolvedValue(
				Response.json({ code, message: "Session expirée" }, { status }),
			);
		using client = setup(callback, undefined, {
			httpService: createFetchHttpService({ fetchImpl: request }),
		}).client;
		let expiredCount = 0;
		using stack = new DisposableStack();
		stack.adopt(
			client.sessionExpired$.subscribe(() => {
				expiredCount += 1;
			}),
			(sub) => sub.unsubscribe(),
		);

		await expect(client.ensureBoundAuthorizationHeader()).resolves.toBeNull();
		expect(expiredCount).toBe(1);
	});
});
