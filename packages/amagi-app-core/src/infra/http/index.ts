export {
	APP_CORE_DEFAULT_AUTH_HTTP_INTERCEPTOR,
	createDefaultAuthHttpInterceptor,
	DEFAULT_AUTHENTICATED_API_PATH_PREFIXES,
	type DefaultAuthenticatedApiPathPrefix,
	type ProvideDefaultAuthHttpInterceptorOptions,
	provideDefaultAuthHttpInterceptor,
} from "./auth-interceptor";
export {
	APP_CORE_HTTP_INTERCEPTOR,
	type HttpInterceptor,
	type HttpInterceptorNext,
	type HttpResolvedRequest,
	provideHttpInterceptor,
} from "./interceptor";
export {
	APP_CORE_HTTP_SERVICE,
	type CreateFetchHttpServiceOptions,
	createFetchHttpService,
	type HttpRequestOptions,
	type HttpService,
	type ProvideFetchHttpServiceOptions,
	provideFetchHttpService,
} from "./service";
export {
	normalizeHttpApiBaseUrl,
	resolveHttpRequestTarget,
} from "./utils";
