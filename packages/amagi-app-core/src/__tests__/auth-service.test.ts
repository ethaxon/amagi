import {
	createEnvironmentForTest,
	createRouterForTest,
	createStorageForTest,
} from "@securitydept/client/test";
import { filter, firstValueFrom, take } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import { createAppContainer } from "../infra/app";
import { AmagiAuthHost } from "../infra/auth";
import {
	AmagiAuthClient,
	createAmagiAuthClientEntry,
} from "../infra/auth/client";
import { isReachableEndpointsSnapshot } from "../infra/endpoints/core";
import { defaultClientSettings } from "../infra/settings";
import { createMemoryStorageService } from "../infra/storage/service";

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
					loginPath: "/api/auth/start/default",
					configProjectionPath: "/api/auth/projection/default",
				},
				{
					source: "dex",
					displayName: "Dex",
					type: "oidc-token-set",
					loginPath: "/api/auth/start/dex",
					configProjectionPath: "/api/auth/projection/dex",
				},
				{
					source: "corp",
					displayName: "Corp",
					type: "oidc-token-set",
					loginPath: "/api/auth/start/corp",
					configProjectionPath: "/api/auth/projection/corp",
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

function createHandle(source: string, baseUrl = "http://localhost:4173") {
	const store = createStorageForTest();
	const synchronize = vi.fn(async (): Promise<string | null> => null);
	const options = {
		baseUrl,
		oidcSource: source,
		host: AmagiAuthHost.Test,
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
		const createdHandles = new Map<string, ReturnType<typeof createHandle>[]>();
		const container = createAppContainer({
			createAuthEntry({ source, settings }) {
				const handle = createHandle(source, settings.apiBaseUrl);
				const existing = createdHandles.get(source) ?? [];
				existing.push(handle);
				createdHandles.set(source, existing);
				return handle.entry;
			},
			storageService: createMemoryStorageService(),
			fetchImpl,
			manualSync: null,
			createDashboardClient: () => () => null,
			settingsInitializer: () => ({
				...defaultClientSettings("http://localhost:4173"),
				enabledAuthSources: ["dex"],
				selectedAuthSource: "dex",
			}),
		});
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

		expect(createdHandles.get("dex")?.length).toBe(1);
		expect(createdHandles.get("dex")?.[0]?.synchronize).toHaveBeenCalledTimes(
			1,
		);
		expect(enabledClientStates.at(-1)).toEqual(["dex"]);
		expect(synchronizingStates.at(-1)).toEqual({});

		enabledClientsSubscription.unsubscribe();
		synchronizingSubscription.unsubscribe();
		await container.dispose();
	});

	it("resolves selected-client auth readiness after only the selected source settles", async () => {
		const dexReady = createDeferred();
		const neverReady = new Promise<void>(() => {});
		const createdHandles = new Map<string, ReturnType<typeof createHandle>[]>();
		const container = createAppContainer({
			createAuthEntry({ source, settings }) {
				const handle = createHandle(source, settings.apiBaseUrl);
				handle.synchronize.mockImplementation(async () => {
					if (source === "dex") {
						await dexReady.promise;
						return null;
					}
					await neverReady;
					return null;
				});
				const existing = createdHandles.get(source) ?? [];
				existing.push(handle);
				createdHandles.set(source, existing);
				return handle.entry;
			},
			storageService: createMemoryStorageService(),
			fetchImpl,
			manualSync: null,
			createDashboardClient: () => () => null,
			settingsInitializer: () => ({
				...defaultClientSettings("http://localhost:4173"),
				enabledAuthSources: ["dex", "corp"],
				selectedAuthSource: "dex",
			}),
		});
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
		expect(createdHandles.get("dex")?.[0]?.synchronize).toHaveBeenCalledTimes(
			1,
		);
		expect(createdHandles.has("corp")).toBe(true);
		expect(createdHandles.get("corp")?.[0]?.synchronize).toHaveBeenCalledTimes(
			0,
		);

		await container.dispose();
	});

	it("clears removed sources and recreates handles after api base URL changes", async () => {
		const createdHandles = new Map<string, ReturnType<typeof createHandle>[]>();
		const container = createAppContainer({
			createAuthEntry({ source, settings }) {
				const handle = createHandle(source, settings.apiBaseUrl);
				const existing = createdHandles.get(source) ?? [];
				existing.push(handle);
				createdHandles.set(source, existing);
				return handle.entry;
			},
			storageService: createMemoryStorageService(),
			fetchImpl,
			manualSync: null,
			createDashboardClient: () => () => null,
			settingsInitializer: () => ({
				...defaultClientSettings("http://localhost:4173"),
				enabledAuthSources: ["dex", "corp"],
				selectedAuthSource: "dex",
			}),
		});
		const services = await container.ready;

		const authService = services.auth;
		const settingsService = services.settings;

		await firstValueFrom(
			authService.selectedClient$.pipe(filter(isAuthClient), take(1)),
		);
		await authService.ensureReady();

		const initialDexHandle = createdHandles.get("dex")?.[0];
		const initialCorpHandle = createdHandles.get("corp")?.[0];
		expect(initialDexHandle).toBeDefined();
		expect(initialCorpHandle).toBeDefined();
		const currentSettings = await firstValueFrom(
			settingsService.settings$.pipe(take(1)),
		);

		await settingsService.replaceSettings({
			...currentSettings,
			enabledAuthSources: ["dex"],
			selectedAuthSource: "dex",
		});
		await authService.ensureReady();

		expect(initialCorpHandle?.logout).toHaveBeenCalledTimes(1);
		expect(initialCorpHandle?.dispose).toHaveBeenCalledTimes(1);
		const updatedSettings = await firstValueFrom(
			settingsService.settings$.pipe(take(1)),
		);

		const endpoints = services.endpoints;
		const checked = await firstValueFrom(
			endpoints
				.probeServerMeta$("http://localhost:9999")
				.pipe(filter(isReachableEndpointsSnapshot)),
		);
		await firstValueFrom(endpoints.commitProbedSnapshot$(checked));
		await settingsService.replaceSettings({
			...updatedSettings,
			apiBaseUrl: "http://localhost:9999",
		});
		await authService.ensureReady();

		expect(initialDexHandle?.logout).toHaveBeenCalledTimes(1);
		expect(initialDexHandle?.dispose).toHaveBeenCalledTimes(1);
		expect(createdHandles.get("dex")?.length).toBe(2);

		await container.dispose();
	});

	it("routes login through the internal command queue and marks the selected client login flow in-flight", async () => {
		const createdHandles = new Map<string, ReturnType<typeof createHandle>[]>();
		const container = createAppContainer({
			createAuthEntry({ source, settings }) {
				const handle = createHandle(source, settings.apiBaseUrl);
				const existing = createdHandles.get(source) ?? [];
				existing.push(handle);
				createdHandles.set(source, existing);
				return handle.entry;
			},
			storageService: createMemoryStorageService(),
			fetchImpl,
			manualSync: null,
			createDashboardClient: () => () => null,
			settingsInitializer: () => ({
				...defaultClientSettings("http://localhost:4173"),
				enabledAuthSources: ["dex"],
				selectedAuthSource: "dex",
			}),
		});
		const services = await container.ready;

		const authService = services.auth;
		await authService.whenAuthenticatedReady();
		const selectedClient = await firstValueFrom(
			authService.selectedClient$.pipe(filter(isAuthClient), take(1)),
		);

		await authService.login("dex");

		expect(createdHandles.get("dex")?.[0]?.login).toHaveBeenCalledTimes(1);
		expect(
			await firstValueFrom(selectedClient.loginInFlight$.pipe(take(1))),
		).toBe(true);

		await container.dispose();
	});

	it("rejects pending selected-client auth readiness when the host scope closes", async () => {
		const selectedSyncStarted = createDeferred();
		const neverReady = new Promise<void>(() => {});
		const container = createAppContainer({
			createAuthEntry({ source, settings }) {
				const handle = createHandle(source, settings.apiBaseUrl);
				handle.synchronize.mockImplementation(async () => {
					selectedSyncStarted.resolve();
					await neverReady;
					return null;
				});
				return handle.entry;
			},
			storageService: createMemoryStorageService(),
			fetchImpl,
			manualSync: null,
			createDashboardClient: () => () => null,
			settingsInitializer: () => ({
				...defaultClientSettings("http://localhost:4173"),
				enabledAuthSources: ["dex"],
				selectedAuthSource: "dex",
			}),
		});
		const services = await container.ready;

		const authService = services.auth;
		const waitForAuthenticated = authService.whenAuthenticatedReady();

		await selectedSyncStarted.promise;
		await container.dispose();

		await expect(waitForAuthenticated).rejects.toThrow(
			"AuthService has been disposed",
		);
	});

	it("rejects pending logout when the host scope closes", async () => {
		const logoutStarted = createDeferred();
		const neverReady = new Promise<void>(() => {});
		const container = createAppContainer({
			createAuthEntry({ source, settings }) {
				const handle = createHandle(source, settings.apiBaseUrl);
				handle.logout.mockImplementation(async () => {
					logoutStarted.resolve();
					await neverReady;
				});
				return handle.entry;
			},
			storageService: createMemoryStorageService(),
			fetchImpl,
			manualSync: null,
			createDashboardClient: () => () => null,
			settingsInitializer: () => ({
				...defaultClientSettings("http://localhost:4173"),
				enabledAuthSources: ["dex"],
				selectedAuthSource: "dex",
			}),
		});
		const services = await container.ready;

		const authService = services.auth;
		await authService.whenAuthenticatedReady();
		await authService.login("dex");
		const logoutPromise = authService.logout("dex");
		await logoutStarted.promise;
		await container.dispose();
		await expect(logoutPromise).rejects.toThrow(
			"AuthService has been disposed",
		);
	});
});
