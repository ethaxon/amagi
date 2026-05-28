export {
	CLIENT_SETTINGS_V1_VERSION,
	ClientLogLevel,
	type ClientSettingsV1,
	defaultClientSettings,
	type PersistedClientSettingsV1,
} from "./core";
export {
	useAppCoreApiBaseUrl,
	useAppCoreSelectedAuthSource,
	useAppCoreSettings,
	useAppCoreSettingsService,
} from "./hooks";
export {
	APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
	APP_CORE_SETTINGS_SERVICE,
	type AppCoreSettingsInitializer,
	type AppCoreSettingsInitializer as AppCoreSettingsInitializerFn,
	type ProvideSettingsOptions,
	provideSettings,
	provideSettingsService,
	type SettingsPersistenceFailure,
	SettingsService,
} from "./service";
export {
	emptyClientSettings,
	isAppCoreClientSettingsConfigured,
	normalizeAppCoreClientSettings,
} from "./utils";
