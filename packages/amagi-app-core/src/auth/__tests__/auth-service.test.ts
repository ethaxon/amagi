// @vitest-environment happy-dom

import { ResourceStatus } from "@securitydept/client";
import {
	createEnvironmentForTest,
	createRouterForTest,
	createStorageForTest,
} from "@securitydept/client/test";
import type { BackendOidcModeClient } from "@securitydept/token-set-context-client/backend-oidc-mode";
import { filter, firstValueFrom, take } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import { createAppContainer } from "../../app";
import { ClientApp, loadInstallationForWeb } from "../../installation";
import { isReachableConnectionSnapshot } from "../../server-connection/snapshot";
import { defaultClientSettings } from "../../settings";
import {
	createMemoryStorageArea,
	createStorageService,
} from "../../storage/service";
import { createTestSnapshot, testHostLayer } from "../../testing/host.fixture";
import { AmagiAuthClient } from "../client";
import { createAmagiAuthClientEntry } from "../registry";

const fetchImpl = (async () =>
	new Response(
		JSON.stringify({
			service: "amagi-api-server",
			defaultOidcSource: "default",
			oidcSources: [
				{
					source: "default",
					displayName: "Default",
					type: "oidc-token-set",
					loginPath: "/api/v1/auth/start/default",
					configProjectionPath: "/api/v1/auth/projection/default",
				},
				{
					source: "dex",
					displayName: "Dex",
					type: "oidc-token-set",
					loginPath: "/api/v1/auth/start/dex",
					configProjectionPath: "/api/v1/auth/projection/dex",
				},
				{
					source: "corp",
					displayName: "Corp",
					type: "oidc-token-set",
					loginPath: "/api/v1/auth/start/corp",
					configProjectionPath: "/api/v1/auth/projection/corp",
				},
			],
		}),
		{ status: 200, headers: { "content-type": "application/json" } },
	)) satisfies typeof fetch;

function createDeferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((resolvePromise) => {
		resolve = resolvePromise;
	});
	return { promise, resolve };
}

function createAuthClientFixture(
	source: string,
	baseUrl = "http://localhost:4173",
) {
	const store = createStorageForTest();
	const synchronize = vi.fn(async (): Promise<string | null> => null);
	const options = {
		baseUrl,
		oidcSource: source,
		loadInstallation: loadInstallationForWeb,
		instanceStorage: createMemoryStorageArea(),
		clientApp: ClientApp.Dashboard,
		environment: createEnvironmentForTest({
			router: createRouterForTest(),
			persistentStorage: { ...store, get: synchronize },
		}),
		httpService: { request: async () => new Response(null, { status: 500 }) },
		defaultPostAuthRedirectUri: `https://example.test/post-auth/${source}`,
	};
	const client = new AmagiAuthClient(options);
	const logout = vi.spyOn(client, "logout");
	const login = vi.spyOn(client, "login");
	const dispose = vi.spyOn(client, "dispose");
	const entry = {
		...createAmagiAuthClientEntry(options),
		clientFactory: () => client,
	};
	return { entry, synchronize, logout, login, dispose };
}

function isAuthClient(
	client: AmagiAuthClient | null,
): client is AmagiAuthClient {
	return client !== null;
}

describe("AuthService", () => {
	it("auto-starts selected-source synchronization and publishes enabled clients after resolution", async () => {
		const clientFixtures = new Map<
			string,
			ReturnType<typeof createAuthClientFixture>[]
		>();
		await using container = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot(),
				createAuthEntry({ source, settings }) {
					const fixture = createAuthClientFixture(source, settings.apiBaseUrl);
					const existing = clientFixtures.get(source) ?? [];
					existing.push(fixture);
					clientFixtures.set(source, existing);
					return fixture.entry;
				},
				fetchImpl,
				settingsInitializer: () => ({
					...defaultClientSettings("http://localhost:4173"),
					enabledAuthSources: ["dex"],
					selectedAuthSource: "dex",
				}),
			}),
		);
		const services = await container.ready;

		const authService = services.auth;
		const enabledClientStates: string[][] = [];
		const synchronizingStates: Array<Record<string, true>> = [];
		const enabledClientsSubscription = authService.enabledClients$.subscribe(
			(enabledClients) => {
				enabledClientStates.push(Object.keys(enabledClients));
			},
		);
		const synchronizingSubscription =
			authService.synchronizingSources$.subscribe((sources) => {
				synchronizingStates.push(sources);
			});

		await authService.whenAuthenticatedReady();

		expect(clientFixtures.get("dex")?.length).toBe(1);
		expect(clientFixtures.get("dex")?.[0]?.synchronize).toHaveBeenCalledTimes(
			1,
		);
		expect(enabledClientStates.at(-1)).toEqual(["dex"]);
		expect(synchronizingStates.at(-1)).toEqual({});

		enabledClientsSubscription.unsubscribe();
		synchronizingSubscription.unsubscribe();
	});

	it("resolves selected-client auth readiness after only the selected source settles", async () => {
		const dexReady = createDeferred();
		const neverReady = new Promise<void>(() => {});
		const clientFixtures = new Map<
			string,
			ReturnType<typeof createAuthClientFixture>[]
		>();
		await using container = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot(),
				createAuthEntry({ source, settings }) {
					const fixture = createAuthClientFixture(source, settings.apiBaseUrl);
					fixture.synchronize.mockImplementation(async () => {
						if (source === "dex") {
							await dexReady.promise;
							return null;
						}
						await neverReady;
						return null;
					});
					const existing = clientFixtures.get(source) ?? [];
					existing.push(fixture);
					clientFixtures.set(source, existing);
					return fixture.entry;
				},
				fetchImpl,
				settingsInitializer: () => ({
					...defaultClientSettings("http://localhost:4173"),
					enabledAuthSources: ["dex", "corp"],
					selectedAuthSource: "dex",
				}),
			}),
		);
		const services = await container.ready;

		const authService = services.auth;
		const waitForAuthenticated = authService.whenAuthenticatedReady();

		let resolved = false;
		void waitForAuthenticated.then(() => {
			resolved = true;
		});
		await Promise.resolve();
		expect(resolved).toBe(false);

		dexReady.resolve();
		await waitForAuthenticated;

		expect(resolved).toBe(true);
		expect(clientFixtures.get("dex")?.[0]?.synchronize).toHaveBeenCalledTimes(
			1,
		);
		expect(clientFixtures.has("corp")).toBe(true);
		expect(clientFixtures.get("corp")?.[0]?.synchronize).toHaveBeenCalledTimes(
			0,
		);
	});

	it("clears removed sources and recreates handles after api base URL changes", async () => {
		const clientFixtures = new Map<
			string,
			ReturnType<typeof createAuthClientFixture>[]
		>();
		await using container = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot(),
				createAuthEntry({ source, settings }) {
					const fixture = createAuthClientFixture(source, settings.apiBaseUrl);
					const existing = clientFixtures.get(source) ?? [];
					existing.push(fixture);
					clientFixtures.set(source, existing);
					return fixture.entry;
				},
				fetchImpl,
				settingsInitializer: () => ({
					...defaultClientSettings("http://localhost:4173"),
					enabledAuthSources: ["dex", "corp"],
					selectedAuthSource: "dex",
				}),
			}),
		);
		const services = await container.ready;

		const authService = services.auth;
		const settingsService = services.settings;

		await firstValueFrom(
			authService.selectedClient$.pipe(filter(isAuthClient), take(1)),
		);
		await authService.ensureReady();

		const initialDexClient = clientFixtures.get("dex")?.[0];
		const initialCorpClient = clientFixtures.get("corp")?.[0];
		expect(initialDexClient).toBeDefined();
		expect(initialCorpClient).toBeDefined();
		const currentSettings = await firstValueFrom(
			settingsService.settings$.pipe(take(1)),
		);

		await settingsService.replaceSettings({
			...currentSettings,
			enabledAuthSources: ["dex"],
			selectedAuthSource: "dex",
		});
		await authService.ensureReady();

		expect(initialCorpClient?.logout).toHaveBeenCalledTimes(1);
		expect(initialCorpClient?.dispose).toHaveBeenCalledTimes(1);
		const updatedSettings = await firstValueFrom(
			settingsService.settings$.pipe(take(1)),
		);

		const serverConnection = services.serverConnection;
		const checked = await firstValueFrom(
			serverConnection
				.probeServerMeta$("http://localhost:9999")
				.pipe(filter(isReachableConnectionSnapshot)),
		);
		await firstValueFrom(serverConnection.commitProbedSnapshot$(checked));
		await settingsService.replaceSettings({
			...updatedSettings,
			apiBaseUrl: "http://localhost:9999",
		});
		await authService.ensureReady();

		expect(initialDexClient?.logout).toHaveBeenCalledTimes(1);
		expect(initialDexClient?.dispose).toHaveBeenCalledTimes(1);
		expect(clientFixtures.get("dex")?.length).toBe(2);
	});

	it("routes login through the internal command queue and marks the selected client login flow in-flight", async () => {
		const clientFixtures = new Map<
			string,
			ReturnType<typeof createAuthClientFixture>[]
		>();
		await using container = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot(),
				createAuthEntry({ source, settings }) {
					const fixture = createAuthClientFixture(source, settings.apiBaseUrl);
					const existing = clientFixtures.get(source) ?? [];
					existing.push(fixture);
					clientFixtures.set(source, existing);
					return fixture.entry;
				},
				fetchImpl,
				settingsInitializer: () => ({
					...defaultClientSettings("http://localhost:4173"),
					enabledAuthSources: ["dex"],
					selectedAuthSource: "dex",
				}),
			}),
		);
		const services = await container.ready;

		const authService = services.auth;
		await authService.whenAuthenticatedReady();
		const selectedClient = await firstValueFrom(
			authService.selectedClient$.pipe(filter(isAuthClient), take(1)),
		);

		await authService.login("dex");

		expect(clientFixtures.get("dex")?.[0]?.login).toHaveBeenCalledTimes(1);
		expect(
			(await firstValueFrom(authService.sessions$)).dex?.loginInFlight,
		).toBe(true);
		expect(await firstValueFrom(authService.selectedClient$)).toBe(
			selectedClient,
		);
		expect(await authService.whenAuthenticatedReady()).toBe(false);
		expect(selectedClient.authSnapshot.get().status).toBe(
			ResourceStatus.Resolved,
		);
	});

	it("distinguishes a principal switch from token renewal on the same connection", async () => {
		const signedIn = {
			version: 1,
			storedAt: 0,
			// Opaque on purpose: nothing here may depend on reading the tokens.
			value: {
				metadata: { principal: { subject: "alice", displayName: "Alice" } },
				tokens: { accessToken: "a", idToken: "b" },
			},
		};
		let client!: AmagiAuthClient;
		await using container = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot(),
				storageService: createStorageService({
					realm: createMemoryStorageArea(),
					local: null,
					session: { area: createMemoryStorageArea(), shared: true },
				}),
				createAuthEntry({ source, settings }) {
					const fixture = createAuthClientFixture(source, settings.apiBaseUrl);
					fixture.synchronize.mockResolvedValue(JSON.stringify(signedIn));
					return {
						...fixture.entry,
						clientFactory: () => {
							client = fixture.entry.clientFactory();
							return client;
						},
					};
				},
				fetchImpl,
				settingsInitializer: () => ({
					...defaultClientSettings("http://localhost:4173"),
					enabledAuthSources: ["dex"],
					selectedAuthSource: "dex",
				}),
			}),
		);
		const { auth } = await container.ready;
		const ended = vi.fn();
		using ownership = new DisposableStack();
		const subscription = auth.loginInvalidated$.subscribe(ended);
		ownership.defer(() => subscription.unsubscribe());

		expect(await auth.whenAuthenticatedReady()).toBe(true);
		const login = await auth.openLoginStorage({ namespace: "test" });
		expect(login).not.toBeNull();
		await login?.area.setRaw("value", "typed");
		const session = await firstValueFrom(auth.authenticatedIdentity$);
		expect(session).toEqual({
			apiBaseUrl: client.baseUrl,
			oidcSource: "dex",
			subject: "alice",
		});
		// What a renewal ends in: other tokens in the same client.
		const sdk: BackendOidcModeClient = Reflect.get(client, "client");
		await sdk.restoreState({
			metadata: { principal: { subject: "alice", displayName: "Alice" } },
			tokens: { accessToken: "renewed", idToken: "renewed" },
		});
		expect(await client.authorizationHeaderValue.whenValue()).toBe(
			"Bearer renewed",
		);
		expect(await firstValueFrom(auth.authenticatedIdentity$)).toEqual(session);
		expect(ended).not.toHaveBeenCalled();
		expect(await login?.isCurrent()).toBe(true);
		expect(
			await (await auth.openLoginStorage({ namespace: "test" }))?.area.getRaw(
				"value",
			),
		).toBe("typed");

		await sdk.restoreState({
			metadata: { principal: { subject: "bob", displayName: "Bob" } },
			tokens: { accessToken: "another", idToken: "opaque" },
		});
		expect(await firstValueFrom(auth.authenticatedIdentity$)).toEqual({
			...session,
			subject: "bob",
		});
		expect(ended).toHaveBeenCalledTimes(1);
		expect(await login?.isCurrent()).toBe(false);
		ended.mockClear();
		await sdk.restoreState({
			metadata: {},
			tokens: { accessToken: "unknown", idToken: "opaque" },
		});
		expect(await firstValueFrom(auth.authenticatedIdentity$)).toBeNull();
		expect(await auth.openLoginStorage({ namespace: "test" })).toBeNull();
		expect(ended).toHaveBeenCalledTimes(1);
		ended.mockClear();
		await auth.logout("dex");
		expect(ended).toHaveBeenCalled();
		expect(await firstValueFrom(auth.authenticatedIdentity$)).toBeNull();
		expect(await auth.openLoginStorage({ namespace: "test" })).toBeNull();

		ended.mockClear();
		await auth.login("dex");
		expect(ended).toHaveBeenCalled();
	});

	it("rejects pending selected-client auth readiness when the host scope closes", async () => {
		const selectedSyncStarted = createDeferred();
		const neverReady = new Promise<void>(() => {});
		await using container = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot(),
				createAuthEntry({ source, settings }) {
					const fixture = createAuthClientFixture(source, settings.apiBaseUrl);
					fixture.synchronize.mockImplementation(async () => {
						selectedSyncStarted.resolve();
						await neverReady;
						return null;
					});
					return fixture.entry;
				},
				fetchImpl,
				settingsInitializer: () => ({
					...defaultClientSettings("http://localhost:4173"),
					enabledAuthSources: ["dex"],
					selectedAuthSource: "dex",
				}),
			}),
		);
		const services = await container.ready;

		const authService = services.auth;
		const waitForAuthenticated = authService.whenAuthenticatedReady();

		await selectedSyncStarted.promise;

		await container[Symbol.asyncDispose]();
		await expect(waitForAuthenticated).rejects.toThrow(
			"AuthService has been disposed",
		);
	});

	it("rejects pending logout when the host scope closes", async () => {
		const logoutStarted = createDeferred();
		const neverReady = new Promise<void>(() => {});
		await using container = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot(),
				createAuthEntry({ source, settings }) {
					const fixture = createAuthClientFixture(source, settings.apiBaseUrl);
					fixture.logout.mockImplementation(async () => {
						logoutStarted.resolve();
						await neverReady;
					});
					return fixture.entry;
				},
				fetchImpl,
				settingsInitializer: () => ({
					...defaultClientSettings("http://localhost:4173"),
					enabledAuthSources: ["dex"],
					selectedAuthSource: "dex",
				}),
			}),
		);
		const services = await container.ready;

		const authService = services.auth;
		await authService.whenAuthenticatedReady();
		await authService.login("dex");
		const logoutPromise = authService.logout("dex");
		await logoutStarted.promise;
		await container[Symbol.asyncDispose]();
		await expect(logoutPromise).rejects.toThrow(
			"AuthService has been disposed",
		);
	});
});
