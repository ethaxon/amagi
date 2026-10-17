export {
	AmagiAuthClient,
	createAmagiAuthClientEntry,
	createAmagiAuthEnvironment,
	type LoadAmagiBoundUserInfoOptions,
	type LoginToAmagiOptions,
} from "./client";
export {
	AmagiAuthHost,
	type AmagiAuthRoutePaths,
	createAmagiAuthRoutePaths,
	createStorageAreaRecordStore,
} from "./core";
export {
	useAppCoreAuthService,
	useAppCoreEnabledAuthClients,
	useAppCoreIsAuthenticated,
	useAppCoreSelectedAuthClient,
	useAppCoreUsableAuthorizationHeader,
} from "./hooks";
export {
	type AppCoreAuthEntryFactory,
	AuthService,
	type CreateAppCoreAuthEntryOptions,
} from "./service";
export type { AuthSourceSessionSignals } from "./session";
