export {
	AuthSourceSessionStatus,
	type AuthSourceSessionView,
	CLIENT_SETTINGS_V1_VERSION,
	ClientLogLevel,
	type ClientMeta,
	type ClientOidcSourceMeta,
	ClientOidcSourceType,
	type ClientSettingsV1,
	ConnectionStatus,
	defaultClientSettings,
} from "./client-meta";
export {
	AmagiAuthHost,
	type AmagiAuthRoutePaths,
	createAmagiAuthRoutePaths,
} from "./core";
export {
	useAppCoreAuthService,
	useAppCoreAuthSessions,
	useAppCoreIsAuthenticated,
	useAppCoreSelectedAuthSession,
	useAppCoreUsableAuthorizationHeader,
} from "./hooks";
export {
	APP_CORE_AUTH_CLIENT_FACTORY,
	APP_CORE_AUTH_SERVICE,
	APP_CORE_INITIAL_AUTH_SESSIONS,
	type AppCoreAuthClientFactory,
	type AppCoreAuthClientHandle,
	AuthService,
	type CreateAppCoreAuthClientOptions,
	createAuthServiceInContext,
	type ProvideAuthOptions,
	provideAuth,
	provideAuthService,
} from "./service";
