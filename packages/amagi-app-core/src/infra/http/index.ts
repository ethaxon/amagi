export {
	createDefaultAuthHttpInterceptor,
	DEFAULT_AUTHENTICATED_API_PATH_PREFIXES,
	type DefaultAuthenticatedApiPathPrefix,
} from "./auth-interceptor";
export type {
	HttpInterceptor,
	HttpInterceptorNext,
	HttpResolvedRequest,
} from "./interceptor";
export {
	type CreateFetchHttpServiceOptions,
	createFetchHttpService,
	type HttpRequestOptions,
	type HttpService,
} from "./service";
export {
	normalizeHttpApiBaseUrl,
	resolveHttpRequestTarget,
} from "./utils";
