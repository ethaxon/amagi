import { type Provider, ReflectiveInjector } from "injection-js";
import { filter, firstValueFrom, take } from "rxjs";
import { describe, expect, it } from "vitest";
import {
	APP_CORE_DESTROY_REF,
	createAppCoreDestroyRef,
	runAppInitializers,
} from "../infra/app";

import {
	ClientLogLevel,
	ClientOidcSourceType,
	type ClientSettingsV1,
	ConnectionStatus,
} from "../infra/auth";
import { createInitialEndpointsSnapshot } from "../infra/endpoints";
import {
	APP_CORE_ENDPOINTS_SERVICE,
	APP_CORE_FETCH,
	type EndpointsService,
	type EndpointsSnapshot,
	provideEndpoints,
	provideEndpointsService,
} from "../infra/endpoints/service";
import {
	APP_CORE_SETTINGS_SERVICE,
	provideSettings,
	provideSettingsService,
	type SettingsService,
} from "../infra/settings/service";
import {
	APP_CORE_STORAGE_SERVICE,
	type StorageService,
} from "../infra/storage/service";

function createInitialSettings(
	overrides?: Partial<ClientSettingsV1>,
): ClientSettingsV1 {
	return {
		apiBaseUrl: "http://127.0.0.1:7800",
		enabledAuthSources: ["default"],
		selectedAuthSource: "default",
		logLevel: ClientLogLevel.Info,
		...overrides,
	};
}

function createEndpointsHarness(options?: {
	initialSettings?: ClientSettingsV1;
	provideInitialSettings?: boolean;
	fetchImpl?: typeof fetch;
}) {
	const destroyRef = createAppCoreDestroyRef();
	const fetchImpl =
		options?.fetchImpl ??
		((async () =>
			new Response(
				JSON.stringify({
					service: "amagi-api-server",
					defaultOidcSource: "default",
					oidcSources: [
						{
							source: "default",
							displayName: "Default",
							type: ClientOidcSourceType.OidcTokenSet,
							loginPath: "/api/auth/token-set/oidc/source/default/start",
							configProjectionPath:
								"/api/auth/token-set/oidc/source/default/config",
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			)) satisfies typeof fetch);
	const providers: Provider[] = [
		{
			provide: APP_CORE_DESTROY_REF,
			useValue: destroyRef,
		},
		{
			provide: APP_CORE_STORAGE_SERVICE,
			useValue: createTestStorageService(),
		},
		{
			provide: APP_CORE_FETCH,
			useValue: fetchImpl,
		},
		provideSettingsService(),
		provideEndpointsService(),
	];

	const injector = ReflectiveInjector.resolveAndCreate(providers);
	const settingsService = injector.get(
		APP_CORE_SETTINGS_SERVICE,
	) as SettingsService;
	const endpointsService = injector.get(
		APP_CORE_ENDPOINTS_SERVICE,
	) as EndpointsService;
	endpointsService.init$.next({
		refreshOnInitialize: false,
	});
	if (options?.provideInitialSettings !== false) {
		settingsService.init$.next(
			() => options?.initialSettings ?? createInitialSettings(),
		);
	}
	return {
		endpointsService,
		settingsService,
	};
}

async function readSnapshot(
	endpointsService: EndpointsService,
): Promise<EndpointsSnapshot> {
	return firstValueFrom(endpointsService.snapshot$.pipe(take(1)));
}

async function readLastAvailableSnapshot(
	endpointsService: EndpointsService,
): Promise<EndpointsSnapshot | null> {
	return firstValueFrom(endpointsService.lastAvailableSnapshot$.pipe(take(1)));
}

async function refreshServerMeta(
	endpointsService: EndpointsService,
): Promise<ClientMeta | null> {
	return firstValueFrom(endpointsService.refreshServerMeta$());
}

async function probeServerMeta(
	endpointsService: EndpointsService,
	apiBaseUrl: string,
): Promise<EndpointsSnapshot> {
	return firstValueFrom(endpointsService.probeServerMeta$(apiBaseUrl));
}

async function commitProbedSnapshot(
	endpointsService: EndpointsService,
	snapshot: EndpointsSnapshot,
): Promise<boolean> {
	return firstValueFrom(endpointsService.commitProbedSnapshot$(snapshot));
}

function createTestStorageService(): StorageService {
	return {
		loadSettings: () => null,
		saveSettings: () => {},
		createPersistentRecordStore: () => createNoopRecordStore(),
		createSessionRecordStore: () => createNoopRecordStore(),
	};
}

function createNoopRecordStore() {
	return {
		async get() {
			return null;
		},
		async set() {},
		async take() {
			return null;
		},
		async remove() {},
	};
}

describe("EndpointsService", () => {
	it("probes a draft endpoint without mutating the saved endpoint snapshot", async () => {
		const { endpointsService } = createEndpointsHarness();

		await refreshServerMeta(endpointsService);
		const probedSnapshot = await probeServerMeta(
			endpointsService,
			"http://127.0.0.1:7801",
		);

		expect(probedSnapshot).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7801",
			connectionStatus: ConnectionStatus.Reachable,
		});
		expect(await readSnapshot(endpointsService)).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800",
			connectionStatus: ConnectionStatus.Reachable,
		});
	});

	it("only commits a probed snapshot back to saved state when the endpoint still matches", async () => {
		const { endpointsService } = createEndpointsHarness();

		const applied = await commitProbedSnapshot(endpointsService, {
			apiBaseUrl: "http://127.0.0.1:7801",
			meta: null,
			connectionStatus: ConnectionStatus.Unreachable,
			connectionMessage: "wrong endpoint",
		});

		expect(applied).toBe(false);
		expect(await readSnapshot(endpointsService)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7800",
			meta: null,
			connectionStatus: ConnectionStatus.Unknown,
			connectionMessage: null,
		});
	});

	it("retains the last available snapshot after a later unreachable update", async () => {
		const { endpointsService } = createEndpointsHarness();

		await refreshServerMeta(endpointsService);
		await commitProbedSnapshot(endpointsService, {
			apiBaseUrl: "http://127.0.0.1:7800",
			meta: null,
			connectionStatus: ConnectionStatus.Unreachable,
			connectionMessage: "offline",
		});

		expect(await readSnapshot(endpointsService)).toMatchObject({
			connectionStatus: ConnectionStatus.Unreachable,
			meta: null,
		});
		expect(await readLastAvailableSnapshot(endpointsService)).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800",
			connectionStatus: ConnectionStatus.Reachable,
		});
	});

	it("refreshes server meta using the current API base URL from SettingsService", async () => {
		const { endpointsService } = createEndpointsHarness();
		const snapshots: EndpointsSnapshot[] = [];
		const subscription = endpointsService.snapshot$.subscribe((snapshot) => {
			snapshots.push(snapshot);
		});

		const meta = await refreshServerMeta(endpointsService);

		expect(meta?.service).toBe("amagi-api-server");
		expect(await readSnapshot(endpointsService)).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800",
			connectionStatus: ConnectionStatus.Reachable,
			connectionMessage: null,
		});
		expect(snapshots).toEqual([
			createInitialEndpointsSnapshot("http://127.0.0.1:7800"),
			expect.objectContaining({
				apiBaseUrl: "http://127.0.0.1:7800",
				connectionStatus: ConnectionStatus.Checking,
			}),
			expect.objectContaining({
				apiBaseUrl: "http://127.0.0.1:7800",
				connectionStatus: ConnectionStatus.Reachable,
			}),
		]);
		subscription.unsubscribe();
	});

	it("marks the endpoint unreachable when meta refresh fails", async () => {
		const { endpointsService } = createEndpointsHarness({
			fetchImpl: (async () => {
				throw new TypeError("Failed to fetch");
			}) as typeof fetch,
		});

		const meta = await refreshServerMeta(endpointsService);

		expect(meta).toBeNull();
		expect(await readSnapshot(endpointsService)).toMatchObject({
			connectionStatus: ConnectionStatus.Unreachable,
			meta: null,
		});
		expect((await readSnapshot(endpointsService)).connectionMessage).toContain(
			"Unable to reach",
		);
	});

	it("resets connection state only when the API base URL changes", async () => {
		const { endpointsService, settingsService } = createEndpointsHarness();

		await refreshServerMeta(endpointsService);
		await settingsService.selectAuthSource(null);
		expect((await readSnapshot(endpointsService)).connectionStatus).toBe(
			ConnectionStatus.Reachable,
		);

		await settingsService.updateApiBaseUrl("http://127.0.0.1:7801");

		expect(await readSnapshot(endpointsService)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7801",
			meta: null,
			connectionStatus: ConnectionStatus.Unknown,
			connectionMessage: null,
		});
	});

	it("publishes saved snapshot stream updates when settings hydrate after idle startup", () => {
		const { endpointsService, settingsService } = createEndpointsHarness({
			provideInitialSettings: false,
		});
		const snapshots: EndpointsService["snapshot$"] extends {
			subscribe: (...args: infer _Args) => unknown;
		}
			? EndpointsSnapshot[]
			: never = [];
		const subscription = endpointsService.snapshot$.subscribe((snapshot) => {
			snapshots.push(snapshot);
		});

		settingsService.init$.next(() =>
			createInitialSettings({ apiBaseUrl: "http://127.0.0.1:7804" }),
		);

		expect(snapshots).toEqual([
			{
				apiBaseUrl: "",
				meta: null,
				connectionStatus: ConnectionStatus.Unknown,
				connectionMessage: null,
			},
			{
				apiBaseUrl: "http://127.0.0.1:7804",
				meta: null,
				connectionStatus: ConnectionStatus.Unknown,
				connectionMessage: null,
			},
		]);

		subscription.unsubscribe();
	});

	it("refreshes from its own initializer after settings restore without host orchestration", async () => {
		const injector = ReflectiveInjector.resolveAndCreate([
			{
				provide: APP_CORE_DESTROY_REF,
				useValue: createAppCoreDestroyRef(),
			},
			...provideSettings({
				initializer: async () =>
					createInitialSettings({ apiBaseUrl: "http://127.0.0.1:7805" }),
			}),
			...provideEndpoints({
				fetchImpl: (async () =>
					new Response(
						JSON.stringify({
							service: "amagi-api-server",
							defaultOidcSource: "default",
							oidcSources: [
								{
									source: "default",
									displayName: "Default",
									type: ClientOidcSourceType.OidcTokenSet,
									loginPath: "/api/auth/token-set/oidc/source/default/start",
									configProjectionPath:
										"/api/auth/token-set/oidc/source/default/config",
								},
							],
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					)) as typeof fetch,
			}),
		]);

		const endpointsService = injector.get(
			APP_CORE_ENDPOINTS_SERVICE,
		) as EndpointsService;

		await runAppInitializers(injector);

		const initializedSnapshot = await firstValueFrom(
			endpointsService.snapshot$.pipe(
				filter(
					(snapshot) =>
						snapshot.apiBaseUrl === "http://127.0.0.1:7805" &&
						snapshot.connectionStatus === ConnectionStatus.Reachable,
				),
				take(1),
			),
		);

		expect(initializedSnapshot).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7805",
			connectionStatus: ConnectionStatus.Reachable,
			connectionMessage: null,
		});
		expect(initializedSnapshot.meta).toMatchObject({
			service: "amagi-api-server",
		});
	});

	it("completes endpoint streams after the injected destroy ref has fired", () => {
		const destroyRef = createAppCoreDestroyRef();
		const { endpointsService, settingsService } = (() => {
			const injector = ReflectiveInjector.resolveAndCreate([
				{
					provide: APP_CORE_DESTROY_REF,
					useValue: destroyRef,
				},
				{
					provide: APP_CORE_STORAGE_SERVICE,
					useValue: createTestStorageService(),
				},
				{
					provide: APP_CORE_FETCH,
					useValue: (async () => {
						throw new Error("fetch should not run after destroy");
					}) as typeof fetch,
				},
				provideSettingsService(),
				provideEndpointsService(),
			]);

			return {
				endpointsService: injector.get(
					APP_CORE_ENDPOINTS_SERVICE,
				) as EndpointsService,
				settingsService: injector.get(
					APP_CORE_SETTINGS_SERVICE,
				) as SettingsService,
			};
		})();
		endpointsService.init$.next({
			refreshOnInitialize: false,
		});
		settingsService.init$.next(() => createInitialSettings());
		let completed = false;
		const subscription = endpointsService.snapshot$.subscribe({
			complete: () => {
				completed = true;
			},
		});

		destroyRef.destroy();

		expect(completed).toBe(true);
		subscription.unsubscribe();
	});

	it("rejects pending refresh requests when the injected destroy ref fires", async () => {
		const destroyRef = createAppCoreDestroyRef();
		let fetchStarted!: () => void;
		const fetchStartedPromise = new Promise<void>((resolve) => {
			fetchStarted = resolve;
		});
		const injector = ReflectiveInjector.resolveAndCreate([
			{
				provide: APP_CORE_DESTROY_REF,
				useValue: destroyRef,
			},
			{
				provide: APP_CORE_STORAGE_SERVICE,
				useValue: createTestStorageService(),
			},
			{
				provide: APP_CORE_FETCH,
				useValue: (async () => {
					fetchStarted();
					return await new Promise<Response>(() => {});
				}) as typeof fetch,
			},
			provideSettingsService(),
			provideEndpointsService(),
		]);
		const settingsService = injector.get(
			APP_CORE_SETTINGS_SERVICE,
		) as SettingsService;
		const endpointsService = injector.get(
			APP_CORE_ENDPOINTS_SERVICE,
		) as EndpointsService;
		endpointsService.init$.next({
			refreshOnInitialize: false,
		});
		settingsService.init$.next(() => createInitialSettings());

		const refreshPromise = firstValueFrom(
			endpointsService.refreshServerMeta$(),
		);
		await fetchStartedPromise;
		destroyRef.destroy();

		await expect(refreshPromise).rejects.toThrow(
			"EndpointsService has been disposed",
		);
	});
});
