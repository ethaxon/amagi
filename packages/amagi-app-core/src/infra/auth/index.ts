export {
	AmagiAuthHost,
	type AmagiAuthRoutePaths,
	createAmagiAuthRoutePaths,
	createStorageAreaRecordStore,
} from "./core";
export {
	useAppCoreAuthService,
	useAppCoreAuthSessions,
	useAppCoreIsAuthenticated,
	useAppCoreSelectedAuthSession,
	useAppCoreSelectedAuthSessionReady,
	useAppCoreUsableAuthorizationHeader,
} from "./hooks";
export {
	APP_CORE_AUTH_CLIENT_FACTORY,
	APP_CORE_AUTH_SERVICE,
	type AppCoreAuthClientFactory,
	AuthService,
	type CreateAppCoreAuthClientOptions,
	type ProvideAuthOptions,
	provideAuth,
	provideAuthService,
} from "./service";
export {
	AuthSourceSessionStatus,
	type AuthSourceSessionView,
} from "./session";
