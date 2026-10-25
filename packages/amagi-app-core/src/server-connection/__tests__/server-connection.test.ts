import { filter, firstValueFrom, lastValueFrom, take } from "rxjs";
import { describe, expect, it } from "vitest";
import { createAppCoreDestroyRef } from "../../app";
import { createFetchHttpService } from "../../http";
import { type ClientSettings, defaultClientSettings } from "../../settings";
import { SettingsService } from "../../settings/service";
import { createMemoryStorageService } from "../../storage/service";
import {
	type ClientMeta,
	ClientOidcSourceType,
	type ConnectionSnapshot,
	ConnectionStatus,
	createCheckingConnectionSnapshot,
	type ReachableConnectionSnapshot,
} from "..";
import { ServerConnectionService } from "../service";

function createInitialSettings(
	overrides?: Partial<ClientSettings>,
): ClientSettings {
	return {
		...defaultClientSettings("http://127.0.0.1:7800"),
		enabledAuthSources: ["default"],
		selectedAuthSource: "default",
		...overrides,
	};
}

function createServerConnectionHarness(options?: {
	initialSettings?: ClientSettings;
	provideInitialSettings?: boolean;
	fetchImpl?: typeof fetch;
	destroyRef?: ReturnType<typeof createAppCoreDestroyRef>;
}) {
	const destroyRef = options?.destroyRef ?? createAppCoreDestroyRef();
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
							loginPath: "/api/v1/auth/token-set/oidc/source/default/start",
							configProjectionPath:
								"/api/v1/auth/token-set/oidc/source/default/config",
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			)) satisfies typeof fetch);
	const settingsService = new SettingsService({
		destroyRef,
		storageService: createMemoryStorageService(),
	});
	const serverConnectionService = new ServerConnectionService({
		destroyRef,
		settingsService,
		httpService: createFetchHttpService({ fetchImpl }),
	});
	if (options?.provideInitialSettings !== false) {
		settingsService.init$.next(
			() => options?.initialSettings ?? createInitialSettings(),
		);
	}
	serverConnectionService.init$.next();
	return {
		serverConnectionService,
		settingsService,
	};
}

async function readSnapshot(
	serverConnectionService: ServerConnectionService,
): Promise<ConnectionSnapshot> {
	return firstValueFrom(serverConnectionService.snapshot$.pipe(take(1)));
}

async function readLastAvailableSnapshot(
	serverConnectionService: ServerConnectionService,
): Promise<ConnectionSnapshot | null> {
	return firstValueFrom(
		serverConnectionService.lastAvailableSnapshot$.pipe(take(1)),
	);
}

async function refreshServerMeta(
	serverConnectionService: ServerConnectionService,
): Promise<ClientMeta | undefined> {
	return firstValueFrom(
		serverConnectionService.refreshServerMetaWithCurrentApiBaseUrl$(),
	);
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
					loginPath: "/api/v1/auth/token-set/oidc/source/default/start",
					configProjectionPath:
						"/api/v1/auth/token-set/oidc/source/default/config",
				},
			],
		}),
		{ status: 200, headers: { "content-type": "application/json" } },
	);
}

async function probeServerMeta(
	serverConnectionService: ServerConnectionService,
	apiBaseUrl: string,
): Promise<ConnectionSnapshot> {
	return lastValueFrom(serverConnectionService.probeServerMeta$(apiBaseUrl));
}

async function commitProbedSnapshot(
	serverConnectionService: ServerConnectionService,
	snapshot: ReachableConnectionSnapshot,
): Promise<boolean> {
	return firstValueFrom(
		serverConnectionService.commitProbedSnapshot$(snapshot),
	);
}

describe("ServerConnectionService", () => {
	it("probes a draft API URL without changing the saved connection snapshot", async () => {
		const { serverConnectionService } = createServerConnectionHarness();

		await refreshServerMeta(serverConnectionService);
		const probedSnapshot = await probeServerMeta(
			serverConnectionService,
			"http://127.0.0.1:7801",
		);

		expect(probedSnapshot).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7801/",
			connectionStatus: ConnectionStatus.Reachable,
		});
		expect(await readSnapshot(serverConnectionService)).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800/",
			connectionStatus: ConnectionStatus.Reachable,
		});
	});

	it("accepts a checked draft snapshot before settings persist the new api base", async () => {
		const { serverConnectionService } = createServerConnectionHarness();
		await refreshServerMeta(serverConnectionService);

		const applied = await commitProbedSnapshot(serverConnectionService, {
			apiBaseUrl: "http://127.0.0.1:7801",
			meta: {
				service: "amagi-api-server",
				defaultOidcSource: "default",
				oidcSources: [
					{
						source: "default",
						displayName: "Default",
						type: ClientOidcSourceType.OidcTokenSet,
						loginPath: "/api/v1/auth/token-set/oidc/source/default/start",
						configProjectionPath:
							"/api/v1/auth/token-set/oidc/source/default/config",
					},
				],
			},
			connectionStatus: ConnectionStatus.Reachable,
		});

		expect(applied).toBe(true);
		expect(await readSnapshot(serverConnectionService)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7801/",
			meta: {
				service: "amagi-api-server",
				defaultOidcSource: "default",
				oidcSources: [
					{
						source: "default",
						displayName: "Default",
						type: ClientOidcSourceType.OidcTokenSet,
						loginPath: "/api/v1/auth/token-set/oidc/source/default/start",
						configProjectionPath:
							"/api/v1/auth/token-set/oidc/source/default/config",
					},
				],
			},
			connectionStatus: ConnectionStatus.Reachable,
		});
	});

	it("retains the last available snapshot after a later unreachable update", async () => {
		const fetchImpl = Object.assign(
			async () => {
				if (!fetchImpl.failedOnce) {
					fetchImpl.failedOnce = true;
					return createMetaResponse("amagi-api-server");
				}

				throw new TypeError("Failed to fetch");
			},
			{ failedOnce: false },
		) as typeof fetch & { failedOnce: boolean };
		const { serverConnectionService } = createServerConnectionHarness({
			fetchImpl,
		});

		await refreshServerMeta(serverConnectionService);

		expect(await readSnapshot(serverConnectionService)).toMatchObject({
			connectionStatus: ConnectionStatus.Unreachable,
		});
		expect(
			await readLastAvailableSnapshot(serverConnectionService),
		).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800/",
			connectionStatus: ConnectionStatus.Reachable,
		});
	});

	it("publishes an unreachable last available snapshot during the first failed refresh", async () => {
		const { serverConnectionService } = createServerConnectionHarness({
			fetchImpl: (async () => {
				throw new TypeError("Failed to fetch");
			}) as typeof fetch,
		});

		await refreshServerMeta(serverConnectionService);

		expect(
			await readLastAvailableSnapshot(serverConnectionService),
		).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800/",
			connectionStatus: ConnectionStatus.Unreachable,
		});
	});

	it("refreshes server meta using the current API base URL from SettingsService", async () => {
		const { serverConnectionService } = createServerConnectionHarness();
		const snapshots: ConnectionSnapshot[] = [];
		const subscription = serverConnectionService.snapshot$.subscribe(
			(snapshot) => {
				snapshots.push(snapshot);
			},
		);

		const meta = await refreshServerMeta(serverConnectionService);

		expect(meta?.service).toBe("amagi-api-server");
		expect(await readSnapshot(serverConnectionService)).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800/",
			connectionStatus: ConnectionStatus.Reachable,
		});
		expect(snapshots).toEqual(
			expect.arrayContaining([
				createCheckingConnectionSnapshot("http://127.0.0.1:7800"),
				expect.objectContaining({
					apiBaseUrl: "http://127.0.0.1:7800/",
					connectionStatus: ConnectionStatus.Reachable,
				}),
			]),
		);
		subscription.unsubscribe();
	});

	it("marks the endpoint unreachable when meta refresh fails", async () => {
		const { serverConnectionService } = createServerConnectionHarness({
			fetchImpl: (async () => {
				throw new TypeError("Failed to fetch");
			}) as typeof fetch,
		});

		const meta = await refreshServerMeta(serverConnectionService);

		expect(meta).toBeUndefined();
		expect(await readSnapshot(serverConnectionService)).toMatchObject({
			connectionStatus: ConnectionStatus.Unreachable,
		});
		expect(
			(await readSnapshot(serverConnectionService)).connectionMessage,
		).toContain("Unable to reach");
	});

	it("does not refresh server meta when settings API base URL changes without a committed snapshot", async () => {
		const { serverConnectionService, settingsService } =
			createServerConnectionHarness();
		const snapshots: ConnectionSnapshot[] = [];
		const subscription = serverConnectionService.snapshot$.subscribe(
			(snapshot) => {
				snapshots.push(snapshot);
			},
		);

		await refreshServerMeta(serverConnectionService);
		await settingsService.selectAuthSource(null);
		expect((await readSnapshot(serverConnectionService)).connectionStatus).toBe(
			ConnectionStatus.Reachable,
		);

		await settingsService.updateApiBaseUrl("http://127.0.0.1:7801");

		expect(await readSnapshot(serverConnectionService)).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800/",
			connectionStatus: ConnectionStatus.Reachable,
		});
		expect(
			snapshots.some(
				(snapshot) =>
					snapshot.apiBaseUrl === "http://127.0.0.1:7801/" &&
					snapshot.connectionStatus === ConnectionStatus.Reachable,
			),
		).toBe(false);
		subscription.unsubscribe();
	});

	it("refreshes when settings hydrate after idle startup", async () => {
		const { serverConnectionService, settingsService } =
			createServerConnectionHarness({
				provideInitialSettings: false,
			});
		const snapshots: ServerConnectionService["snapshot$"] extends {
			subscribe: (...args: infer _Args) => unknown;
		}
			? ConnectionSnapshot[]
			: never = [];
		const subscription = serverConnectionService.snapshot$.subscribe(
			(snapshot) => {
				snapshots.push(snapshot);
			},
		);

		settingsService.init$.next(() =>
			createInitialSettings({ apiBaseUrl: "http://127.0.0.1:7804" }),
		);

		const hydratedSnapshot = await firstValueFrom(
			serverConnectionService.snapshot$.pipe(
				filter(
					(snapshot) =>
						snapshot.apiBaseUrl === "http://127.0.0.1:7804/" &&
						snapshot.connectionStatus === ConnectionStatus.Reachable,
				),
				take(1),
			),
		);

		expect(hydratedSnapshot).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7804/",
			connectionStatus: ConnectionStatus.Reachable,
		});
		expect(snapshots).toEqual(
			expect.arrayContaining([
				createCheckingConnectionSnapshot("http://127.0.0.1:7804"),
				expect.objectContaining({
					apiBaseUrl: "http://127.0.0.1:7804/",
					connectionStatus: ConnectionStatus.Reachable,
				}),
			]),
		);

		subscription.unsubscribe();
	});

	it("refreshes server metadata when settings are restored", async () => {
		const { serverConnectionService, settingsService } =
			createServerConnectionHarness({
				destroyRef: createAppCoreDestroyRef(),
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
									loginPath: "/api/v1/auth/token-set/oidc/source/default/start",
									configProjectionPath:
										"/api/v1/auth/token-set/oidc/source/default/config",
								},
							],
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					)) as typeof fetch,
				provideInitialSettings: false,
			});

		settingsService.init$.next(async () =>
			createInitialSettings({ apiBaseUrl: "http://127.0.0.1:7805" }),
		);

		const initializedSnapshot = await firstValueFrom(
			serverConnectionService.snapshot$.pipe(
				filter(
					(snapshot) =>
						snapshot.apiBaseUrl === "http://127.0.0.1:7805/" &&
						snapshot.connectionStatus === ConnectionStatus.Reachable,
				),
				take(1),
			),
		);

		expect(initializedSnapshot).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7805/",
			connectionStatus: ConnectionStatus.Reachable,
		});
		expect(initializedSnapshot.meta).toMatchObject({
			service: "amagi-api-server",
		});
	});

	it("completes endpoint streams after the injected destroy ref has fired", () => {
		const destroyRef = createAppCoreDestroyRef();
		const { serverConnectionService, settingsService } = (() => {
			const { serverConnectionService, settingsService } =
				createServerConnectionHarness({
					destroyRef: destroyRef,
					fetchImpl: (async () => {
						throw new Error("fetch should not run after destroy");
					}) as typeof fetch,
					provideInitialSettings: false,
				});

			return { serverConnectionService, settingsService };
		})();
		settingsService.init$.next(() => createInitialSettings());
		serverConnectionService.init$.next();
		let completed = false;
		const subscription = serverConnectionService.snapshot$.subscribe({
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
		const { serverConnectionService, settingsService } =
			createServerConnectionHarness({
				destroyRef: destroyRef,
				fetchImpl: (async () => {
					fetchStarted();
					return await new Promise<Response>(() => {});
				}) as typeof fetch,
				provideInitialSettings: false,
			});
		settingsService.init$.next(() => createInitialSettings());
		serverConnectionService.init$.next();

		const refreshPromise = firstValueFrom(
			serverConnectionService.refreshServerMetaWithCurrentApiBaseUrl$(),
		);
		await fetchStartedPromise;
		destroyRef.destroy();

		await expect(refreshPromise).rejects.toThrow(
			"ServerConnectionService has been disposed",
		);
	});
});
