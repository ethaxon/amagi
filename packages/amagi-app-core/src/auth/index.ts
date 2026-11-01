export {
	AmagiAuthClient,
	type CreateAmagiAuthClientOptions,
	isUnrecoverableSessionError,
	type LoadAmagiBoundUserInfoOptions,
	type LoginToAmagiOptions,
} from "./client";
export {
	type AmagiAuthRoutePaths,
	createAmagiAuthRoutePaths,
} from "./oidc";
export { createStorageAreaRecordStore } from "./record-store";
export {
	type AmagiAuthClientEntry,
	createAmagiAuthClientEntry,
} from "./registry";
export {
	type AppCoreAuthEntryFactory,
	type AuthenticatedIdentity,
	AuthService,
	type CreateAppCoreAuthEntryOptions,
} from "./service";
export { createAmagiAuthEnvironmentForWeb } from "./web-environment";
export {
	createWebAuthnClient,
	createWebAuthnClientForWeb,
	type WebAuthnAssertionJson,
	type WebAuthnClient,
	type WebAuthnRegistrationJson,
} from "./webauthn";
