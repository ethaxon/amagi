import { filter, firstValueFrom, lastValueFrom, take } from "rxjs";
import { describe, expect, it } from "vitest";
import { createAppCoreDestroyRef } from "../infra/app";

import {
	type ClientMeta,
	ClientOidcSourceType,
	ConnectionStatus,
	createCheckingEndpointsSnapshot,
	type EndpointsSnapshot,
	type ReachableEndpointsSnapshot,
} from "../infra/endpoints";
import { EndpointsService } from "../infra/endpoints/service";
import { createFetchHttpService } from "../infra/http";
import { ClientLogLevel, type ClientSettingsV1 } from "../infra/settings";
import { SettingsService } from "../infra/settings/service";
import { createMemoryStorageService } from "../infra/storage/service";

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
							loginPath: "/api/auth/token-set/oidc/source/default/start",
							configProjectionPath:
								"/api/auth/token-set/oidc/source/default/config",
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			)) satisfies typeof fetch);
	const settingsService = new SettingsService({
		destroyRef,
		storageService: createMemoryStorageService(),
	});
	const endpointsService = new EndpointsService({
		destroyRef,
		settingsService,
		httpService: createFetchHttpService({ fetchImpl }),
	});
	if (options?.provideInitialSettings !== false) {
		settingsService.init$.next(
			() => options?.initialSettings ?? createInitialSettings(),
		);
	}
	endpointsService.init$.next();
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
): Promise<ClientMeta | undefined> {
	return firstValueFrom(
		endpointsService.refreshServerMetaWithCurrentApiBaseUrl$(),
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
	return lastValueFrom(endpointsService.probeServerMeta$(apiBaseUrl));
}

async function commitProbedSnapshot(
	endpointsService: EndpointsService,
	snapshot: ReachableEndpointsSnapshot,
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
			apiBaseUrl: "http://127.0.0.1:7801/",
			connectionStatus: ConnectionStatus.Reachable,
		});
		expect(await readSnapshot(endpointsService)).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800/",
			connectionStatus: ConnectionStatus.Reachable,
		});
	});

	it("accepts a checked draft snapshot before settings persist the new api base", async () => {
		const { endpointsService } = createEndpointsHarness();
		await refreshServerMeta(endpointsService);

		const applied = await commitProbedSnapshot(endpointsService, {
			apiBaseUrl: "http://127.0.0.1:7801",
			meta: {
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
			},
			connectionStatus: ConnectionStatus.Reachable,
		});

		expect(applied).toBe(true);
		expect(await readSnapshot(endpointsService)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7801/",
			meta: {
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
		const { endpointsService } = createEndpointsHarness({
			fetchImpl,
		});

		await refreshServerMeta(endpointsService);

		expect(await readSnapshot(endpointsService)).toMatchObject({
			connectionStatus: ConnectionStatus.Unreachable,
		});
		expect(await readLastAvailableSnapshot(endpointsService)).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800/",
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
			apiBaseUrl: "http://127.0.0.1:7800/",
			connectionStatus: ConnectionStatus.Unreachable,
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
			apiBaseUrl: "http://127.0.0.1:7800/",
			connectionStatus: ConnectionStatus.Reachable,
		});
		expect(snapshots).toEqual(
			expect.arrayContaining([
				createCheckingEndpointsSnapshot("http://127.0.0.1:7800"),
				expect.objectContaining({
					apiBaseUrl: "http://127.0.0.1:7800/",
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

		expect(meta).toBeUndefined();
		expect(await readSnapshot(endpointsService)).toMatchObject({
			connectionStatus: ConnectionStatus.Unreachable,
		});
		expect((await readSnapshot(endpointsService)).connectionMessage).toContain(
			"Unable to reach",
		);
	});

	it("does not refresh server meta when settings API base URL changes without a committed snapshot", async () => {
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

		await settingsService.updateApiBaseUrl("http://127.0.0.1:7801");

		expect(await readSnapshot(endpointsService)).toMatchObject({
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

		const hydratedSnapshot = await firstValueFrom(
			endpointsService.snapshot$.pipe(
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
				createCheckingEndpointsSnapshot("http://127.0.0.1:7804"),
				expect.objectContaining({
					apiBaseUrl: "http://127.0.0.1:7804/",
					connectionStatus: ConnectionStatus.Reachable,
				}),
			]),
		);

		subscription.unsubscribe();
	});

	it("refreshes after settings restore without host orchestration", async () => {
		const { endpointsService, settingsService } = createEndpointsHarness({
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
								loginPath: "/api/auth/token-set/oidc/source/default/start",
								configProjectionPath:
									"/api/auth/token-set/oidc/source/default/config",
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
			endpointsService.snapshot$.pipe(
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
		const { endpointsService, settingsService } = (() => {
			const { endpointsService, settingsService } = createEndpointsHarness({
				destroyRef: destroyRef,
				fetchImpl: (async () => {
					throw new Error("fetch should not run after destroy");
				}) as typeof fetch,
				provideInitialSettings: false,
			});

			return { endpointsService, settingsService };
		})();
		settingsService.init$.next(() => createInitialSettings());
		endpointsService.init$.next();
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
		const { endpointsService, settingsService } = createEndpointsHarness({
			destroyRef: destroyRef,
			fetchImpl: (async () => {
				fetchStarted();
				return await new Promise<Response>(() => {});
			}) as typeof fetch,
			provideInitialSettings: false,
		});
		settingsService.init$.next(() => createInitialSettings());
		endpointsService.init$.next();

		const refreshPromise = firstValueFrom(
			endpointsService.refreshServerMetaWithCurrentApiBaseUrl$(),
		);
		await fetchStartedPromise;
		destroyRef.destroy();

		await expect(refreshPromise).rejects.toThrow(
			"EndpointsService has been disposed",
		);
	});
});
