import type { AuthSnapshot } from "@securitydept/token-set-context-client/orchestration";
import { isEqual } from "es-toolkit";
import {
	BehaviorSubject,
	combineLatest,
	distinctUntilChanged,
	firstValueFrom,
	map,
	take,
} from "rxjs";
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
} from "../infra/auth";
import { AmagiAuthClient } from "../infra/auth/client";
import {
	APP_CORE_AUTH_SERVICE,
	type AuthService,
	provideAuth,
} from "../infra/auth/service";
import {
	AuthSourceRuntimePhase,
	createIdleRuntimeState,
	deriveSessionView,
} from "../infra/auth/utils";
import { provideEndpoints } from "../infra/endpoints/service";
import { provideFetchHttpService } from "../infra/http";
import { defaultClientSettings } from "../infra/settings";
import {
	APP_CORE_SETTINGS_SERVICE,
	provideSettings,
	type SettingsService,
} from "../infra/settings/service";
import {
	createMemoryStorageService,
	provideStorageService,
} from "../infra/storage/service";

function provideTestHttpService() {
	return provideFetchHttpService({
		fetchImpl: (async () =>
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
			)) as typeof fetch,
	});
}

function provideTestStorageService() {
	return provideStorageService(createMemoryStorageService());
}

function provideReadyEndpoints() {
	return provideEndpoints();
}

function createDeferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((resolvePromise) => {
		resolve = resolvePromise;
	});
	return { promise, resolve };
}

function createHandle(source: string) {
	const snapshot$ = new BehaviorSubject<AuthSnapshot | null>(null);
	const runtimeState$ = new BehaviorSubject(createIdleRuntimeState());
	const authorizationHeader$ = snapshot$.pipe(
		map((snapshot) =>
			snapshot ? `Bearer ${snapshot.tokens.accessToken}` : null,
		),
		distinctUntilChanged(),
	);
	const session$ = combineLatest([
		snapshot$,
		authorizationHeader$,
		runtimeState$,
	]).pipe(
		map(([snapshot, authorizationHeader, runtimeState]) =>
			deriveSessionView({
				source,
				endpointSnapshot: null,
				handleState: {
					source,
					snapshot,
					authorizationHeader,
				},
				runtimeState,
			}),
		),
		distinctUntilChanged(isEqual),
	);
	const login = vi.fn(() => `https://example.test/login/${source}`);
	const logout = vi.fn(async () => {});
	const dispose = vi.fn();
	const ensureReady = vi.fn(async () => null);
	const client = Object.assign(
		Object.create(AmagiAuthClient.prototype) as AmagiAuthClient,
		{
			source,
			baseUrl: "http://localhost:4173",
			oidcSource: source,
			paths: createAmagiAuthRoutePaths({ oidcSource: source }),
			snapshot$,
			authorizationHeader$,
			runtimeState$,
			session$,
			isAuthenticated$: snapshot$.pipe(
				map((snapshot) => snapshot !== null),
				distinctUntilChanged(),
			),
			async ensureReady() {
				runtimeState$.next({
					phase: AuthSourceRuntimePhase.Synchronizing,
					message: null,
				});
				try {
					const result = await ensureReady();
					runtimeState$.next({
						phase: AuthSourceRuntimePhase.Ready,
						message: null,
					});
					return result;
				} catch (error) {
					runtimeState$.next({
						phase: AuthSourceRuntimePhase.Error,
						message: error instanceof Error ? error.message : String(error),
					});
					throw error;
				}
			},
			authSnapshot: () => snapshot$.getValue(),
			authorizationHeader: () => {
				const snapshot = snapshot$.getValue();
				return snapshot ? `Bearer ${snapshot.tokens.accessToken}` : null;
			},
			isAuthenticated: () => snapshot$.getValue() !== null,
			createLoginUrl: () => `https://example.test/login/${source}`,
			login() {
				runtimeState$.next({
					phase: AuthSourceRuntimePhase.Authenticating,
					message: null,
				});
				return login();
			},
			async logout() {
				await logout();
				runtimeState$.next({
					phase: AuthSourceRuntimePhase.Ready,
					message: null,
				});
			},
			dispose,
			loadBoundUserInfo: async () => {
				throw new Error("not implemented in auth-service test");
			},
		},
	);

	return {
		client,
		logout,
		dispose,
		ensureReady,
		login,
	};
}

describe("AuthService", () => {
	it("auto-starts selected-source synchronization and publishes session streams after resolution", async () => {
		const createdHandles = new Map<string, ReturnType<typeof createHandle>[]>();
		const injector = createAppCoreInjector({
			hostProviders: createAppCoreHostProviders({
				createAuthClient({ source }) {
					const entry = createHandle(source);
					const existing = createdHandles.get(source) ?? [];
					existing.push(entry);
					createdHandles.set(source, existing);
					return entry.client;
				},
			}),
			providers: [
				provideTestStorageService(),
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex"],
						selectedAuthSource: "dex",
					}),
				}),
				provideTestHttpService(),
				...provideReadyEndpoints(),
				...provideAuth(),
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

		await authService.whenSelectedSessionReady();

		expect(createdHandles.get("dex")?.length).toBe(1);
		expect(createdHandles.get("dex")?.[0]?.ensureReady).toHaveBeenCalledTimes(
			1,
		);
		expect(sessionsStates.at(-1)).toEqual({
			dex: { status: AuthSourceSessionStatus.Unauthenticated },
		});
		expect(synchronizingStates.at(-1)).toEqual({});

		sessionsSubscription.unsubscribe();
		synchronizingSubscription.unsubscribe();
		disposeAppCoreInjector(injector);
	});

	it("resolves selected-session readiness after only the selected source settles", async () => {
		const dexReady = createDeferred();
		const neverReady = new Promise<void>(() => {});
		const createdHandles = new Map<string, ReturnType<typeof createHandle>[]>();
		const injector = createAppCoreInjector({
			hostProviders: createAppCoreHostProviders({
				createAuthClient({ source }) {
					const entry = createHandle(source);
					entry.ensureReady.mockImplementation(async () => {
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
					return entry.client;
				},
			}),
			providers: [
				provideTestStorageService(),
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex", "corp"],
						selectedAuthSource: "dex",
					}),
				}),
				provideTestHttpService(),
				...provideReadyEndpoints(),
				...provideAuth(),
			],
		});
		await runAppInitializers(injector);

		const authService = injector.get(APP_CORE_AUTH_SERVICE) as AuthService;
		const waitForSelected = authService.whenSelectedSessionReady();

		let resolved = false;
		void waitForSelected.then(() => {
			resolved = true;
		});
		await Promise.resolve();
		expect(resolved).toBe(false);

		dexReady.resolve();
		await waitForSelected;

		expect(resolved).toBe(true);
		expect(createdHandles.get("dex")?.[0]?.ensureReady).toHaveBeenCalledTimes(
			1,
		);
		expect(createdHandles.has("corp")).toBe(true);
		expect(createdHandles.get("corp")?.[0]?.ensureReady).toHaveBeenCalledTimes(
			0,
		);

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
					return entry.client;
				},
			}),
			providers: [
				provideTestStorageService(),
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex", "corp"],
						selectedAuthSource: "dex",
					}),
				}),
				provideTestHttpService(),
				...provideReadyEndpoints(),
				...provideAuth(),
			],
		});
		await runAppInitializers(injector);

		const authService = injector.get(APP_CORE_AUTH_SERVICE) as AuthService;
		const settingsService = injector.get(
			APP_CORE_SETTINGS_SERVICE,
		) as SettingsService;

		await authService.whenSelectedSessionReady();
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
					return entry.client;
				},
			}),
			providers: [
				provideTestStorageService(),
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex"],
						selectedAuthSource: "dex",
					}),
				}),
				provideTestHttpService(),
				...provideReadyEndpoints(),
				...provideAuth(),
			],
		});
		await runAppInitializers(injector);

		const authService = injector.get(APP_CORE_AUTH_SERVICE) as AuthService;
		await authService.whenSelectedSessionReady();

		await authService.login("dex");

		expect(createdHandles.get("dex")?.[0]?.login).toHaveBeenCalledTimes(1);
		const sessions = await Promise.resolve(
			authService.store.get(authService.sessionsAtom),
		);
		expect(sessions.dex).toMatchObject({
			source: "dex",
			status: AuthSourceSessionStatus.Authenticating,
		});

		disposeAppCoreInjector(injector);
	});

	it("rejects pending selected-session readiness when the injector is destroyed", async () => {
		const selectedSyncStarted = createDeferred();
		const neverReady = new Promise<void>(() => {});
		const injector = createAppCoreInjector({
			hostProviders: createAppCoreHostProviders({
				createAuthClient({ source }) {
					const entry = createHandle(source);
					entry.ensureReady.mockImplementation(async () => {
						selectedSyncStarted.resolve();
						await neverReady;
						return null;
					});
					return entry.client;
				},
			}),
			providers: [
				provideTestStorageService(),
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex"],
						selectedAuthSource: "dex",
					}),
				}),
				provideTestHttpService(),
				...provideReadyEndpoints(),
				...provideAuth(),
			],
		});
		await runAppInitializers(injector);

		const authService = injector.get(APP_CORE_AUTH_SERVICE) as AuthService;
		const waitForSelected = authService.whenSelectedSessionReady();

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
					entry.logout.mockImplementation(async () => {
						logoutStarted.resolve();
						await neverReady;
					});
					return entry.client;
				},
			}),
			providers: [
				provideTestStorageService(),
				...provideSettings({
					initializer: () => ({
						...defaultClientSettings("http://localhost:4173"),
						enabledAuthSources: ["dex"],
						selectedAuthSource: "dex",
					}),
				}),
				provideTestHttpService(),
				...provideReadyEndpoints(),
				...provideAuth(),
			],
		});
		await runAppInitializers(injector);

		const authService = injector.get(APP_CORE_AUTH_SERVICE) as AuthService;
		await authService.whenSelectedSessionReady();
		await authService.login("dex");
		const logoutPromise = authService.logout("dex");
		await logoutStarted.promise;
		disposeAppCoreInjector(injector);
		await expect(logoutPromise).rejects.toThrow(
			"AuthService has been disposed",
		);
	});
});
