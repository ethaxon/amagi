import { type Provider, ReflectiveInjector } from "injection-js";
import { filter, firstValueFrom, take } from "rxjs";
import { describe, expect, it } from "vitest";
import {
	APP_CORE_DESTROY_REF,
	createAppCoreDestroyRef,
	runAppInitializers,
} from "../infra/app";

import {
	type ClientMeta,
	ClientOidcSourceType,
	ConnectionStatus,
	createInitialEndpointsSnapshot,
} from "../infra/endpoints";
import {
	APP_CORE_ENDPOINTS_SERVICE,
	type EndpointsService,
	type EndpointsSnapshot,
	provideEndpoints,
	provideEndpointsService,
} from "../infra/endpoints/service";
import { provideFetchHttpService } from "../infra/http";
import { ClientLogLevel, type ClientSettingsV1 } from "../infra/settings";
import {
	APP_CORE_SETTINGS_SERVICE,
	provideSettings,
	provideSettingsService,
	type SettingsService,
} from "../infra/settings/service";
import {
	createMemoryStorageService,
	provideStorageService,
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
		provideStorageService(createMemoryStorageService()),
		provideFetchHttpService({ fetchImpl }),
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

function createMetaResponse(service: string): Response {
	return new Response(
		JSON.stringify({
			service,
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
	);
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

	it("accepts a checked draft snapshot before settings persist the new api base", async () => {
		const { endpointsService } = createEndpointsHarness();
		await refreshServerMeta(endpointsService);

		const applied = await commitProbedSnapshot(endpointsService, {
			apiBaseUrl: "http://127.0.0.1:7801",
			meta: null,
			connectionStatus: ConnectionStatus.Unreachable,
			connectionMessage: "wrong endpoint",
		});

		expect(applied).toBe(true);
		expect(await readSnapshot(endpointsService)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7801",
			meta: null,
			connectionStatus: ConnectionStatus.Unreachable,
			connectionMessage: "wrong endpoint",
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

	it("publishes an unreachable last available snapshot during the first failed refresh", async () => {
		const { endpointsService } = createEndpointsHarness({
			fetchImpl: (async () => {
				throw new TypeError("Failed to fetch");
			}) as typeof fetch,
		});

		await refreshServerMeta(endpointsService);

		expect(await readLastAvailableSnapshot(endpointsService)).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800",
			connectionStatus: ConnectionStatus.Unreachable,
			meta: null,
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
		expect(snapshots).toEqual(
			expect.arrayContaining([
				createInitialEndpointsSnapshot("http://127.0.0.1:7800"),
				expect.objectContaining({
					apiBaseUrl: "http://127.0.0.1:7800",
					connectionStatus: ConnectionStatus.Checking,
				}),
				expect.objectContaining({
					apiBaseUrl: "http://127.0.0.1:7800",
					connectionStatus: ConnectionStatus.Reachable,
				}),
			]),
		);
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

	it("reactively refreshes server meta when the API base URL changes", async () => {
		const { endpointsService, settingsService } = createEndpointsHarness();
		const snapshots: EndpointsSnapshot[] = [];
		const subscription = endpointsService.snapshot$.subscribe((snapshot) => {
			snapshots.push(snapshot);
		});

		await refreshServerMeta(endpointsService);
		await settingsService.selectAuthSource(null);
		expect((await readSnapshot(endpointsService)).connectionStatus).toBe(
			ConnectionStatus.Reachable,
		);

		const nextReachableSnapshotPromise = firstValueFrom(
			endpointsService.snapshot$.pipe(
				filter(
					(snapshot) =>
						snapshot.apiBaseUrl === "http://127.0.0.1:7801" &&
						snapshot.connectionStatus === ConnectionStatus.Reachable,
				),
				take(1),
			),
		);
		await settingsService.updateApiBaseUrl("http://127.0.0.1:7801");
		const nextReachableSnapshot = await nextReachableSnapshotPromise;

		expect(nextReachableSnapshot).toEqual({
			apiBaseUrl: "http://127.0.0.1:7801",
			meta: expect.objectContaining({
				service: "amagi-api-server",
			}),
			connectionStatus: ConnectionStatus.Reachable,
			connectionMessage: null,
		});
		expect(snapshots).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					apiBaseUrl: "http://127.0.0.1:7801",
					connectionStatus: ConnectionStatus.Unknown,
				}),
				expect.objectContaining({
					apiBaseUrl: "http://127.0.0.1:7801",
					connectionStatus: ConnectionStatus.Checking,
				}),
				expect.objectContaining({
					apiBaseUrl: "http://127.0.0.1:7801",
					connectionStatus: ConnectionStatus.Reachable,
				}),
			]),
		);
		subscription.unsubscribe();
	});

	it("ignores a superseded refresh result after the API base URL changes", async () => {
		let startFirstRefresh!: () => void;
		let startSecondRefresh!: () => void;
		let resolveFirstRefresh!: (response: Response) => void;
		let resolveSecondRefresh!: (response: Response) => void;

		const firstRefreshStarted = new Promise<void>((resolve) => {
			startFirstRefresh = resolve;
		});
		const secondRefreshStarted = new Promise<void>((resolve) => {
			startSecondRefresh = resolve;
		});

		const { endpointsService, settingsService } = createEndpointsHarness({
			provideInitialSettings: false,
			fetchImpl: (async (input) => {
				const url =
					typeof input === "string"
						? input
						: input instanceof Request
							? input.url
							: String(input);

				if (url.startsWith("http://127.0.0.1:7800")) {
					startFirstRefresh();
					return await new Promise<Response>((resolve) => {
						resolveFirstRefresh = resolve;
					});
				}

				if (url.startsWith("http://127.0.0.1:7801")) {
					startSecondRefresh();
					return await new Promise<Response>((resolve) => {
						resolveSecondRefresh = resolve;
					});
				}

				throw new Error(`Unexpected fetch URL: ${url}`);
			}) as typeof fetch,
		});

		settingsService.init$.next(() => createInitialSettings());
		await firstRefreshStarted;

		const latestSnapshotPromise = firstValueFrom(
			endpointsService.snapshot$.pipe(
				filter(
					(snapshot) =>
						snapshot.apiBaseUrl === "http://127.0.0.1:7801" &&
						snapshot.connectionStatus === ConnectionStatus.Reachable,
				),
				take(1),
			),
		);

		await settingsService.updateApiBaseUrl("http://127.0.0.1:7801");
		await secondRefreshStarted;

		resolveSecondRefresh(createMetaResponse("server-7801"));
		const latestSnapshot = await latestSnapshotPromise;
		resolveFirstRefresh(createMetaResponse("server-7800"));

		expect(latestSnapshot).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7801",
			connectionStatus: ConnectionStatus.Reachable,
			meta: expect.objectContaining({
				service: "server-7801",
			}),
		});
		expect(await readSnapshot(endpointsService)).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7801",
			connectionStatus: ConnectionStatus.Reachable,
			meta: expect.objectContaining({
				service: "server-7801",
			}),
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
				apiBaseUrl: "http://127.0.0.1:7804",
				meta: null,
				connectionStatus: ConnectionStatus.Unknown,
				connectionMessage: null,
			},
		]);

		subscription.unsubscribe();
	});

	it("refreshes after settings restore without host orchestration", async () => {
		const injector = ReflectiveInjector.resolveAndCreate([
			{
				provide: APP_CORE_DESTROY_REF,
				useValue: createAppCoreDestroyRef(),
			},
			provideStorageService(createMemoryStorageService()),
			provideFetchHttpService({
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
			...provideSettings({
				initializer: async () =>
					createInitialSettings({ apiBaseUrl: "http://127.0.0.1:7805" }),
			}),
			...provideEndpoints(),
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
				provideStorageService(createMemoryStorageService()),
				provideFetchHttpService({
					fetchImpl: (async () => {
						throw new Error("fetch should not run after destroy");
					}) as typeof fetch,
				}),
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
			provideStorageService(createMemoryStorageService()),
			provideFetchHttpService({
				fetchImpl: (async () => {
					fetchStarted();
					return await new Promise<Response>(() => {});
				}) as typeof fetch,
			}),
			provideSettingsService(),
			provideEndpointsService(),
		]);
		const settingsService = injector.get(
			APP_CORE_SETTINGS_SERVICE,
		) as SettingsService;
		const endpointsService = injector.get(
			APP_CORE_ENDPOINTS_SERVICE,
		) as EndpointsService;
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
