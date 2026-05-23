import { firstValueFrom, take } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import {
	createAppCoreHostProviders,
	createAppCoreInjector,
	disposeAppCoreInjector,
	runAppInitializers,
} from "../infra/app";
import {
	AuthSourceSessionStatus,
	createAmagiAuthRoutePaths,
	defaultClientSettings,
} from "../infra/auth";
import {
	APP_CORE_AUTH_SERVICE,
	type AuthService,
	provideAuth,
} from "../infra/auth/service";
import { provideEndpoints } from "../infra/endpoints/service";
import {
	APP_CORE_SETTINGS_SERVICE,
	provideSettings,
	type SettingsService,
} from "../infra/settings/service";

function createDeferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((resolvePromise) => {
		resolve = resolvePromise;
	});
	return { promise, resolve };
}

function createHandle(source: string) {
	const login = vi.fn(() => `https://example.test/login/${source}`);
	const logout = vi.fn(async () => {});
	const dispose = vi.fn();
	const ensureReady = vi.fn(async () => null);
	const client = {
		baseUrl: "http://localhost:4173",
		oidcSource: source,
		paths: createAmagiAuthRoutePaths({ oidcSource: source }),
		ensureReady,
		authSnapshot: () => null,
		authorizationHeader: () => null,
		isAuthenticated: () => false,
		createLoginUrl: () => `https://example.test/login/${source}`,
		login,
		logout,
		loadBoundUserInfo: async () => {
			throw new Error("not implemented in auth-service test");
		},
	};

	return {
		handle: {
			source,
			client,
			dispose,
		},
		logout,
		dispose,
		ensureReady,
		login,
	};
}

describe("AuthService", () => {
	it("does not auto-start synchronization before host kickoff and publishes session streams after start", async () => {
		const createdHandles = new Map<string, ReturnType<typeof createHandle>[]>();
		const injector = createAppCoreInjector({
			hostProviders: createAppCoreHostProviders({
				createAuthClient({ source }) {
					const entry = createHandle(source);
					const existing = createdHandles.get(source) ?? [];
					existing.push(entry);
					createdHandles.set(source, existing);
					return entry.handle;
				},
			}),
			providers: [
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex"],
						selectedAuthSource: "dex",
					}),
				}),
				...provideEndpoints({ refreshOnInitialize: false }),
				...provideAuth({ startOnInitialize: false }),
			],
		});
		await runAppInitializers(injector);

		const authService = injector.get(APP_CORE_AUTH_SERVICE) as AuthService;
		const sessionsStates: Array<Record<string, { status: string }>> = [];
		const synchronizingStates: Array<Record<string, true>> = [];
		const sessionsSubscription = authService.sessions$.subscribe((sessions) => {
			sessionsStates.push(
				Object.fromEntries(
					Object.entries(sessions).map(([source, session]) => [
						source,
						{ status: session.status },
					]),
				),
			);
		});
		const synchronizingSubscription =
			authService.synchronizingSources$.subscribe((sources) => {
				synchronizingStates.push(sources);
			});

		expect(createdHandles.size).toBe(0);
		authService.startSessionSynchronization();
		await authService.waitForSelectedSessionSynchronization();

		expect(createdHandles.get("dex")?.[0]?.ensureReady).toHaveBeenCalledTimes(
			1,
		);
		expect(
			sessionsStates.some(
				(state) => state.dex?.status === AuthSourceSessionStatus.Unknown,
			),
		).toBe(true);
		expect(sessionsStates.at(-1)).toEqual({
			dex: { status: AuthSourceSessionStatus.Unauthenticated },
		});
		expect(synchronizingStates.some((state) => state.dex === true)).toBe(true);
		expect(synchronizingStates.at(-1)).toEqual({});

		sessionsSubscription.unsubscribe();
		synchronizingSubscription.unsubscribe();
		disposeAppCoreInjector(injector);
	});

	it("waits only for the selected source synchronization", async () => {
		const dexReady = createDeferred();
		const neverReady = new Promise<void>(() => {});
		const createdHandles = new Map<string, ReturnType<typeof createHandle>[]>();
		const injector = createAppCoreInjector({
			hostProviders: createAppCoreHostProviders({
				createAuthClient({ source }) {
					const entry = createHandle(source);
					entry.handle.client.ensureReady = vi.fn(async () => {
						if (source === "dex") {
							await dexReady.promise;
							return null;
						}
						await neverReady;
						return null;
					});
					const existing = createdHandles.get(source) ?? [];
					existing.push(entry);
					createdHandles.set(source, existing);
					return entry.handle;
				},
			}),
			providers: [
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex", "corp"],
						selectedAuthSource: "dex",
					}),
				}),
				...provideEndpoints({ refreshOnInitialize: false }),
				...provideAuth({ startOnInitialize: false }),
			],
		});
		await runAppInitializers(injector);

		const authService = injector.get(APP_CORE_AUTH_SERVICE) as AuthService;
		const waitForSelected = authService.waitForSelectedSessionSynchronization();

		let resolved = false;
		void waitForSelected.then(() => {
			resolved = true;
		});
		await Promise.resolve();
		expect(resolved).toBe(false);

		dexReady.resolve();
		await waitForSelected;

		expect(resolved).toBe(true);
		expect(
			createdHandles.get("dex")?.[0]?.handle.client.ensureReady,
		).toHaveBeenCalledTimes(1);
		expect(createdHandles.has("corp")).toBe(false);

		disposeAppCoreInjector(injector);
	});

	it("clears removed sources and recreates handles after api base URL changes", async () => {
		const createdHandles = new Map<string, ReturnType<typeof createHandle>[]>();
		const injector = createAppCoreInjector({
			hostProviders: createAppCoreHostProviders({
				createAuthClient({ source }) {
					const entry = createHandle(source);
					const existing = createdHandles.get(source) ?? [];
					existing.push(entry);
					createdHandles.set(source, existing);
					return entry.handle;
				},
			}),
			providers: [
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex", "corp"],
						selectedAuthSource: "dex",
					}),
				}),
				...provideEndpoints({ refreshOnInitialize: false }),
				...provideAuth({ startOnInitialize: false }),
			],
		});
		await runAppInitializers(injector);

		const authService = injector.get(APP_CORE_AUTH_SERVICE) as AuthService;
		const settingsService = injector.get(
			APP_CORE_SETTINGS_SERVICE,
		) as SettingsService;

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

		await settingsService.replaceSettings({
			...updatedSettings,
			apiBaseUrl: "http://localhost:9999",
		});
		await authService.ensureReady();

		expect(initialDexHandle?.logout).toHaveBeenCalledTimes(1);
		expect(initialDexHandle?.dispose).toHaveBeenCalledTimes(1);
		expect(createdHandles.get("dex")?.length).toBe(2);

		disposeAppCoreInjector(injector);
	});

	it("routes login through the internal command queue and marks the session authenticating", async () => {
		const createdHandles = new Map<string, ReturnType<typeof createHandle>[]>();
		const injector = createAppCoreInjector({
			hostProviders: createAppCoreHostProviders({
				createAuthClient({ source }) {
					const entry = createHandle(source);
					const existing = createdHandles.get(source) ?? [];
					existing.push(entry);
					createdHandles.set(source, existing);
					return entry.handle;
				},
			}),
			providers: [
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex"],
						selectedAuthSource: "dex",
					}),
				}),
				...provideEndpoints({ refreshOnInitialize: false }),
				...provideAuth({ startOnInitialize: false }),
			],
		});
		await runAppInitializers(injector);

		const authService = injector.get(APP_CORE_AUTH_SERVICE) as AuthService;

		await authService.login("dex");

		expect(createdHandles.get("dex")?.[0]?.login).toHaveBeenCalledTimes(1);
		expect(authService.store.get(authService.sessionsAtom).dex).toMatchObject({
			source: "dex",
			status: AuthSourceSessionStatus.Authenticating,
		});

		disposeAppCoreInjector(injector);
	});

	it("rejects pending selected-source synchronization when the injector is destroyed", async () => {
		const selectedSyncStarted = createDeferred();
		const neverReady = new Promise<void>(() => {});
		const injector = createAppCoreInjector({
			hostProviders: createAppCoreHostProviders({
				createAuthClient({ source }) {
					const entry = createHandle(source);
					entry.handle.client.ensureReady = vi.fn(async () => {
						selectedSyncStarted.resolve();
						await neverReady;
						return null;
					});
					return entry.handle;
				},
			}),
			providers: [
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex"],
						selectedAuthSource: "dex",
					}),
				}),
				...provideEndpoints({ refreshOnInitialize: false }),
				...provideAuth({ startOnInitialize: false }),
			],
		});
		await runAppInitializers(injector);

		const authService = injector.get(APP_CORE_AUTH_SERVICE) as AuthService;
		const waitForSelected = authService.waitForSelectedSessionSynchronization();

		await selectedSyncStarted.promise;
		disposeAppCoreInjector(injector);

		await expect(waitForSelected).rejects.toThrow(
			"AuthService has been disposed",
		);
	});

	it("rejects pending logout when the injector is destroyed", async () => {
		const logoutStarted = createDeferred();
		const neverReady = new Promise<void>(() => {});
		const injector = createAppCoreInjector({
			hostProviders: createAppCoreHostProviders({
				createAuthClient({ source }) {
					const entry = createHandle(source);
					entry.handle.client.logout = vi.fn(async () => {
						logoutStarted.resolve();
						await neverReady;
					});
					return entry.handle;
				},
			}),
			providers: [
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex"],
						selectedAuthSource: "dex",
					}),
				}),
				...provideEndpoints({ refreshOnInitialize: false }),
				...provideAuth({ startOnInitialize: false }),
			],
		});
		await runAppInitializers(injector);

		const authService = injector.get(APP_CORE_AUTH_SERVICE) as AuthService;
		await authService.login("dex");
		const logoutPromise = authService.logout("dex");
		await logoutStarted.promise;
		disposeAppCoreInjector(injector);
		await expect(logoutPromise).rejects.toThrow(
			"AuthService has been disposed",
		);
	});
});
