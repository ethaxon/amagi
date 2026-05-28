import { InjectionToken, type Provider } from "injection-js";

export interface HttpResolvedRequest {
	readonly originalUrl: string | URL;
	readonly resolvedUrl: URL;
	readonly normalizedApiBase: URL | null;
	readonly init: RequestInit;
}

export type HttpInterceptorNext = (init?: RequestInit) => Promise<Response>;

export interface HttpInterceptor {
	intercept(
		request: HttpResolvedRequest,
		next: HttpInterceptorNext,
	): Promise<Response> | Response;
}

export interface RunHttpInterceptorChainOptions {
	interceptors: readonly HttpInterceptor[];
	request: HttpResolvedRequest;
	terminal: (request: HttpResolvedRequest) => Promise<Response>;
}

export const APP_CORE_HTTP_INTERCEPTOR = new InjectionToken<
	ReadonlyArray<HttpInterceptor>
>("APP_CORE_HTTP_INTERCEPTOR");

export function runHttpInterceptorChain(
	options: RunHttpInterceptorChainOptions,
): Promise<Response> {
	function runHttpInterceptorChainAtIndex(
		index: number,
		currentInit: RequestInit,
	): Promise<Response> {
		const interceptor = options.interceptors[index];
		const request = {
			...options.request,
			init: currentInit,
		};

		if (!interceptor) {
			return options.terminal(request);
		}

		return Promise.resolve(
			interceptor.intercept(request, (nextInit) =>
				runHttpInterceptorChainAtIndex(
					index + 1,
					mergeRequestInit(currentInit, nextInit),
				),
			),
		);
	}

	function mergeRequestInit(
		base: RequestInit,
		override?: RequestInit,
	): RequestInit {
		if (!override) {
			return base;
		}

		const headers = new Headers(base.headers);
		for (const [key, value] of new Headers(override.headers).entries()) {
			headers.set(key, value);
		}

		return {
			...base,
			...override,
			headers,
		};
	}

	return runHttpInterceptorChainAtIndex(0, options.request.init);
}

export function provideHttpInterceptor(interceptor: HttpInterceptor): Provider {
	return {
		provide: APP_CORE_HTTP_INTERCEPTOR,
		useValue: interceptor,
		multi: true,
	};
}
