import { type Provider, ReflectiveInjector } from "injection-js";
import { firstValueFrom, take } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import {
	APP_CORE_DESTROY_REF,
	createAppCoreDestroyRef,
	runAppInitializers,
} from "../infra/app";
import {
	ClientLogLevel,
	type ClientSettingsV1,
	defaultClientSettings,
} from "../infra/settings";
import {
	APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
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

function createSettingsHarness(options?: {
	initialSettings?: ClientSettingsV1;
	provideInitialSettings?: boolean;
	storageService?: StorageService;
}) {
	const destroyRef = createAppCoreDestroyRef();
	const storageService =
		options?.storageService ??
		createTestStorageService({ saveSettings: vi.fn() });
	const providers: Provider[] = [
		{
			provide: APP_CORE_DESTROY_REF,
			useValue: destroyRef,
		},
		{
			provide: APP_CORE_STORAGE_SERVICE,
			useValue: storageService,
		},
		provideSettingsService(),
	];

	const injector = ReflectiveInjector.resolveAndCreate(providers);
	const service = injector.get(APP_CORE_SETTINGS_SERVICE) as SettingsService;
	if (options?.provideInitialSettings !== false) {
		service.init$.next(
			() => options?.initialSettings ?? createInitialSettings(),
		);
	}
	return {
		destroyRef,
		storageService,
		service,
	};
}

function createTestStorageService(options?: {
	loadSettings?: () =>
		| ClientSettingsV1
		| Promise<ClientSettingsV1 | null>
		| null;
	saveSettings?: (key: string, value: ClientSettingsV1) => void | Promise<void>;
}): StorageService {
	const getJson = (async (key: string) => {
		if (key !== APP_CORE_CLIENT_SETTINGS_STORAGE_KEY) {
			return null;
		}
		return options?.loadSettings?.() ?? null;
	}) as StorageService["local"]["getJson"];

	const localArea: StorageService["local"] = {
		async getRaw() {
			return null;
		},
		async setRaw() {},
		getJson,
		async setJson(key: string, value: unknown) {
			if (key !== APP_CORE_CLIENT_SETTINGS_STORAGE_KEY) {
				return;
			}
			await options?.saveSettings?.(key, value as ClientSettingsV1);
		},
		async remove() {},
		async clear() {},
		async keys() {
			return [];
		},
	} satisfies StorageService["local"];
	return {
		local: localArea,
		session: {
			async getRaw() {
				return null;
			},
			async setRaw() {},
			async getJson() {
				return null;
			},
			async setJson() {},
			async remove() {},
			async clear() {},
			async keys() {
				return [];
			},
		},
	};
}

async function readCurrentSettings(
	service: SettingsService,
): Promise<ClientSettingsV1> {
	return firstValueFrom(service.settings$.pipe(take(1)));
}

describe("SettingsService", () => {
	it("normalizes and persists replacement settings", async () => {
		const saveSettings = vi.fn();
		const { service } = createSettingsHarness({
			storageService: createTestStorageService({ saveSettings }),
		});

		service.replaceSettings({
			apiBaseUrl: " http://127.0.0.1:7801/ ",
			enabledAuthSources: [" default ", "", "primary", "default"],
			selectedAuthSource: "missing",
			logLevel: ClientLogLevel.Debug,
		});

		expect(saveSettings).toHaveBeenCalledWith(
			APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
			{
				apiBaseUrl: "http://127.0.0.1:7801/",
				enabledAuthSources: ["default", "primary"],
				selectedAuthSource: "default",
				logLevel: ClientLogLevel.Debug,
			},
		);
		expect(await readCurrentSettings(service)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7801/",
			enabledAuthSources: ["default", "primary"],
			selectedAuthSource: "default",
			logLevel: ClientLogLevel.Debug,
		});
	});

	it("reselects the first enabled auth source when the current source is removed", async () => {
		const { service } = createSettingsHarness({
			initialSettings: createInitialSettings({
				enabledAuthSources: ["primary", "secondary"],
				selectedAuthSource: "secondary",
			}),
		});

		service.updateEnabledAuthSources(["primary"]);

		expect(await readCurrentSettings(service)).toMatchObject({
			enabledAuthSources: ["primary"],
			selectedAuthSource: "primary",
		});
	});

	it("publishes normalized settings changes on settings$", async () => {
		const saveSettings = vi.fn();
		const { service } = createSettingsHarness({
			storageService: createTestStorageService({ saveSettings }),
		});
		const observer = vi.fn();
		const subscription = service.settings$.subscribe(observer);

		service.replaceSettings({
			apiBaseUrl: " http://127.0.0.1:7801/ ",
			enabledAuthSources: [" default ", "default", "secondary"],
			selectedAuthSource: " secondary ",
			logLevel: ClientLogLevel.Info,
		});

		expect(saveSettings).toHaveBeenCalledTimes(1);
		expect(observer).toHaveBeenLastCalledWith({
			apiBaseUrl: "http://127.0.0.1:7801/",
			enabledAuthSources: ["default", "secondary"],
			selectedAuthSource: "secondary",
			logLevel: ClientLogLevel.Info,
		});

		subscription.unsubscribe();
	});

	it("serializes update commands against the latest settings value", async () => {
		const { service } = createSettingsHarness();

		Promise.all([
			service.updateApiBaseUrl(" http://127.0.0.1:7805/ "),
			service.updateEnabledAuthSources([" primary ", "secondary", "primary"]),
		]);

		expect(await readCurrentSettings(service)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7805/",
			enabledAuthSources: ["primary", "secondary"],
			selectedAuthSource: "primary",
			logLevel: ClientLogLevel.Info,
		});
	});

	it("keeps in-memory settings updates available while persistence is pending", async () => {
		let resolvePersist!: () => void;
		const { destroyRef, service } = createSettingsHarness({
			storageService: createTestStorageService({
				saveSettings: () =>
					new Promise<void>((resolve) => {
						resolvePersist = resolve;
					}),
			}),
		});

		service.replaceSettings(
			createInitialSettings({ apiBaseUrl: "http://127.0.0.1:7808" }),
		);

		expect(await readCurrentSettings(service)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7808",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: ClientLogLevel.Info,
		});

		destroyRef.destroy();
		resolvePersist();
	});

	it("reports persistence failures without rolling back in-memory settings", async () => {
		const { service } = createSettingsHarness({
			storageService: createTestStorageService({
				saveSettings: () => {
					throw new Error("storage unavailable");
				},
			}),
		});
		const failurePromise = firstValueFrom(
			service.persistenceFailures$.pipe(take(1)),
		);

		service.replaceSettings(
			createInitialSettings({ apiBaseUrl: "http://127.0.0.1:7809" }),
		);

		expect(await readCurrentSettings(service)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7809",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: ClientLogLevel.Info,
		});
		await expect(failurePromise).resolves.toMatchObject({
			settings: {
				apiBaseUrl: "http://127.0.0.1:7809",
				enabledAuthSources: ["default"],
				selectedAuthSource: "default",
				logLevel: ClientLogLevel.Info,
			},
		});
	});

	it("supports empty startup and later host hydration without persistence side effects", async () => {
		const saveSettings = vi.fn();
		const { service } = createSettingsHarness({
			provideInitialSettings: false,
			storageService: createTestStorageService({ saveSettings }),
		});
		const observer = vi.fn();
		const subscription = service.settings$.subscribe(observer);
		expect(observer).not.toHaveBeenCalled();

		service.init$.next(() =>
			createInitialSettings({
				apiBaseUrl: " http://127.0.0.1:7802/ ",
				selectedAuthSource: " missing ",
				enabledAuthSources: [" primary ", "", "primary"],
			}),
		);

		expect(saveSettings).not.toHaveBeenCalled();
		expect(await readCurrentSettings(service)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7802/",
			enabledAuthSources: ["primary"],
			selectedAuthSource: "primary",
			logLevel: ClientLogLevel.Info,
		});
		subscription.unsubscribe();
	});

	it("publishes RxJS settings values once hydrated settings exist", () => {
		const { service } = createSettingsHarness({
			provideInitialSettings: false,
		});
		const settingsValues: ClientSettingsV1[] = [];
		const subscription = service.settings$.subscribe((settings) => {
			settingsValues.push(settings);
		});

		service.init$.next(() =>
			createInitialSettings({ apiBaseUrl: "http://127.0.0.1:7803" }),
		);

		expect(settingsValues).toEqual([
			{
				apiBaseUrl: "http://127.0.0.1:7803",
				enabledAuthSources: ["default"],
				selectedAuthSource: "default",
				logLevel: ClientLogLevel.Info,
			},
		]);

		subscription.unsubscribe();
	});

	it("waits for hydrated settings before resolving whenSettingsReady without initial settings", async () => {
		const { service } = createSettingsHarness({
			provideInitialSettings: false,
		});

		const readyPromise = service.whenSettingsReady();
		service.init$.next(() =>
			createInitialSettings({ apiBaseUrl: "http://127.0.0.1:7809" }),
		);

		await expect(readyPromise).resolves.toEqual({
			apiBaseUrl: "http://127.0.0.1:7809",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: ClientLogLevel.Info,
		});
	});

	it("hydrates initializer settings through provideSettings", async () => {
		const injector = ReflectiveInjector.resolveAndCreate([
			{
				provide: APP_CORE_DESTROY_REF,
				useValue: createAppCoreDestroyRef(),
			},
			{
				provide: APP_CORE_STORAGE_SERVICE,
				useValue: createTestStorageService(),
			},
			...provideSettings({
				initializer: () =>
					createInitialSettings({
						apiBaseUrl: " http://127.0.0.1:7810/ ",
						enabledAuthSources: [" primary ", "secondary", "primary"],
						selectedAuthSource: "missing",
					}),
			}),
		]);
		const service = injector.get(APP_CORE_SETTINGS_SERVICE) as SettingsService;
		let resolved = false;
		void service.whenSettingsReady().then(() => {
			resolved = true;
		});
		await Promise.resolve();
		expect(resolved).toBe(false);

		await runAppInitializers(injector);

		expect(await readCurrentSettings(service)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7810/",
			enabledAuthSources: ["primary", "secondary"],
			selectedAuthSource: "primary",
			logLevel: ClientLogLevel.Info,
		});
	});

	it("hydrates storage-backed settings when no explicit initializer is provided", async () => {
		const injector = ReflectiveInjector.resolveAndCreate([
			{
				provide: APP_CORE_DESTROY_REF,
				useValue: createAppCoreDestroyRef(),
			},
			{
				provide: APP_CORE_STORAGE_SERVICE,
				useValue: createTestStorageService({
					loadSettings: async () =>
						createInitialSettings({
							apiBaseUrl: " http://127.0.0.1:7811/ ",
							enabledAuthSources: [" default ", "secondary"],
							selectedAuthSource: " secondary ",
						}),
				}),
			},
			...provideSettings(),
		]);
		const service = injector.get(APP_CORE_SETTINGS_SERVICE) as SettingsService;

		await runAppInitializers(injector);

		expect(await readCurrentSettings(service)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7811/",
			enabledAuthSources: ["default", "secondary"],
			selectedAuthSource: "secondary",
			logLevel: ClientLogLevel.Info,
		});
	});

	it("falls back to empty client settings when no initializer or stored settings exist", async () => {
		const injector = ReflectiveInjector.resolveAndCreate([
			{
				provide: APP_CORE_DESTROY_REF,
				useValue: createAppCoreDestroyRef(),
			},
			{
				provide: APP_CORE_STORAGE_SERVICE,
				useValue: createTestStorageService(),
			},
			...provideSettings(),
		]);
		const service = injector.get(APP_CORE_SETTINGS_SERVICE) as SettingsService;

		await runAppInitializers(injector);

		expect(await readCurrentSettings(service)).toEqual(
			defaultClientSettings(""),
		);
	});

	it("treats empty initializer settings as ready after hydration", async () => {
		const injector = ReflectiveInjector.resolveAndCreate([
			{
				provide: APP_CORE_DESTROY_REF,
				useValue: createAppCoreDestroyRef(),
			},
			{
				provide: APP_CORE_STORAGE_SERVICE,
				useValue: createTestStorageService(),
			},
			...provideSettings({
				initializer: () => defaultClientSettings(""),
			}),
		]);
		const service = injector.get(APP_CORE_SETTINGS_SERVICE) as SettingsService;

		const readyPromise = service.whenSettingsReady();
		await runAppInitializers(injector);

		await expect(readyPromise).resolves.toEqual({
			apiBaseUrl: "",
			enabledAuthSources: [],
			selectedAuthSource: null,
			logLevel: ClientLogLevel.Info,
		});
	});

	it("hydrates async initializer settings without host-side hydrate calls", async () => {
		const saveSettings = vi.fn();
		const injector = ReflectiveInjector.resolveAndCreate([
			{
				provide: APP_CORE_DESTROY_REF,
				useValue: createAppCoreDestroyRef(),
			},
			{
				provide: APP_CORE_STORAGE_SERVICE,
				useValue: createTestStorageService({ saveSettings }),
			},
			...provideSettings({
				initializer: async () =>
					createInitialSettings({
						apiBaseUrl: " http://127.0.0.1:7804/ ",
						enabledAuthSources: [" default ", "secondary"],
						selectedAuthSource: " secondary ",
					}),
			}),
		]);
		const service = injector.get(APP_CORE_SETTINGS_SERVICE) as SettingsService;
		let resolved = false;
		void service.whenSettingsReady().then(() => {
			resolved = true;
		});
		await Promise.resolve();
		expect(resolved).toBe(false);

		await runAppInitializers(injector);

		expect(saveSettings).not.toHaveBeenCalled();
		expect(await readCurrentSettings(service)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7804/",
			enabledAuthSources: ["default", "secondary"],
			selectedAuthSource: "secondary",
			logLevel: ClientLogLevel.Info,
		});
	});

	it("ignores initializer seeds after the injected destroy ref has fired", async () => {
		const destroyRef = createAppCoreDestroyRef();
		const injector = ReflectiveInjector.resolveAndCreate([
			{
				provide: APP_CORE_DESTROY_REF,
				useValue: destroyRef,
			},
			{
				provide: APP_CORE_STORAGE_SERVICE,
				useValue: createTestStorageService(),
			},
			...provideSettings({
				initializer: async () =>
					createInitialSettings({ apiBaseUrl: "http://127.0.0.1:7806" }),
			}),
		]);
		const service = injector.get(APP_CORE_SETTINGS_SERVICE) as SettingsService;

		destroyRef.destroy();
		await runAppInitializers(injector);

		await expect(service.whenSettingsReady()).rejects.toThrow(
			"SettingsService has been disposed",
		);
	});
});
