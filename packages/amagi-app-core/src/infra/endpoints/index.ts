export {
	useAppCoreConnectionMessage,
	useAppCoreConnectionStatus,
	useAppCoreEndpointSnapshot,
	useAppCoreEndpointsService,
} from "./hooks";
export {
	APP_CORE_ENDPOINTS_SERVICE,
	APP_CORE_FETCH,
	type AppCoreEndpointsInitializer,
	type AppCoreEndpointsInitializerFn,
	createEndpointsServiceInContext,
	type EndpointsInitializationRequest,
	EndpointsService,
	type ProvideEndpointsOptions,
	provideEndpoints,
	provideEndpointsService,
} from "./service";
export {
	areEndpointsSnapshotsEqual,
	createInitialEndpointsSnapshot,
	type EndpointsSnapshot,
	isEndpointsSnapshotAvailable,
} from "./utils";
