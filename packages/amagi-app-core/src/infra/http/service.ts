import { type HttpInterceptor, runHttpInterceptorChain } from "./interceptor";
import { resolveHttpRequestTarget } from "./utils";

export interface HttpRequestOptions extends RequestInit {
	url: string | URL;
	apiBaseUrl?: string | URL | null;
}

export interface HttpService {
	request(options: HttpRequestOptions): Promise<Response>;
}

export interface CreateFetchHttpServiceOptions {
	fetchImpl?: typeof fetch;
	interceptors?: readonly HttpInterceptor[];
}

class FetchHttpService implements HttpService {
	constructor(
		private readonly fetchImpl: typeof fetch,
		private readonly interceptors: readonly HttpInterceptor[],
	) {}

	request(options: HttpRequestOptions): Promise<Response> {
		const { resolvedUrl, normalizedApiBase } = resolveHttpRequestTarget({
			url: options.url,
			apiBaseUrl: options.apiBaseUrl,
		});
		const { url: _url, apiBaseUrl: _apiBaseUrl, ...init } = options;

		return runHttpInterceptorChain({
			interceptors: this.interceptors,
			request: {
				originalUrl: options.url,
				resolvedUrl,
				normalizedApiBase,
				init: { ...init },
			},
			terminal: (request) => this.fetchImpl(request.resolvedUrl, request.init),
		});
	}
}

export function createFetchHttpService(
	options: CreateFetchHttpServiceOptions = {},
): HttpService {
	const fetchImpl = (() => {
		if (options.fetchImpl) {
			return options.fetchImpl;
		}

		if (typeof globalThis.fetch !== "function") {
			throw new Error("fetch is not available in the current environment.");
		}

		return globalThis.fetch.bind(globalThis);
	})();

	return new FetchHttpService(fetchImpl, options.interceptors ?? []);
}
