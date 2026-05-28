import { type FactoryProvider, InjectionToken, Injector } from "injection-js";
import { APP_CORE_AUTH_SERVICE, type AuthService } from "../auth/service";
import {
	APP_CORE_SETTINGS_SERVICE,
	type SettingsService,
} from "../settings/service";
import {
	APP_CORE_HTTP_INTERCEPTOR,
	type HttpInterceptor,
	type HttpInterceptorNext,
	type HttpResolvedRequest,
} from "./interceptor";
import { normalizeHttpApiBaseUrl } from "./utils";

export const DEFAULT_AUTHENTICATED_API_PATH_PREFIXES = [
	"/api/v1/dashboard",
	"/api/v1/sync",
] as const;

export type DefaultAuthenticatedApiPathPrefix =
	(typeof DEFAULT_AUTHENTICATED_API_PATH_PREFIXES)[number];

export interface ProvideDefaultAuthHttpInterceptorOptions {
	protectedPathPrefixes?: readonly string[];
}

export const APP_CORE_DEFAULT_AUTH_HTTP_INTERCEPTOR =
	new InjectionToken<HttpInterceptor>("APP_CORE_DEFAULT_AUTH_HTTP_INTERCEPTOR");

class DefaultAuthHttpInterceptor implements HttpInterceptor {
	constructor(
		private readonly injector: Injector,
		private readonly protectedPathPrefixes: readonly string[],
	) {}

	async intercept(request: HttpResolvedRequest, next: HttpInterceptorNext) {
		const currentAuthorizationHeader = new Headers(request.init.headers).get(
			"authorization",
		);
		if (
			typeof currentAuthorizationHeader === "string" &&
			currentAuthorizationHeader.trim().length > 0
		) {
			return next();
		}

		const settingsService = this.injector.get<SettingsService | null>(
			APP_CORE_SETTINGS_SERVICE,
			null,
		);
		const authService = this.injector.get<AuthService | null>(
			APP_CORE_AUTH_SERVICE,
			null,
		);
		if (!settingsService || !authService) {
			return next();
		}

		let settingsApiBase: URL | null;
		try {
			const settings = await settingsService.whenSettingsReady();
			settingsApiBase = normalizeHttpApiBaseUrl(settings.apiBaseUrl);
		} catch {
			return next();
		}

		if (!settingsApiBase) {
			return next();
		}

		if (
			request.normalizedApiBase &&
			request.normalizedApiBase.href !== settingsApiBase.href
		) {
			return next();
		}

		if (!request.resolvedUrl.href.startsWith(settingsApiBase.href)) {
			return next();
		}

		if (
			!this.protectedPathPrefixes.some(
				function matchesProtectedPathPrefix(prefix) {
					return (
						request.resolvedUrl.pathname === prefix ||
						request.resolvedUrl.pathname.startsWith(`${prefix}/`)
					);
				},
			)
		) {
			return next();
		}

		const authorizationHeader =
			await authService.whenUsableAuthorizationHeaderReady();
		if (!authorizationHeader) {
			return next();
		}

		const headers = new Headers(request.init.headers);
		headers.set("authorization", authorizationHeader);
		return next({
			headers,
		});
	}
}

export function createDefaultAuthHttpInterceptor(
	injector: Injector,
	options: ProvideDefaultAuthHttpInterceptorOptions = {},
): HttpInterceptor {
	return new DefaultAuthHttpInterceptor(
		injector,
		options.protectedPathPrefixes ?? DEFAULT_AUTHENTICATED_API_PATH_PREFIXES,
	);
}

export function provideDefaultAuthHttpInterceptor(
	options: ProvideDefaultAuthHttpInterceptorOptions = {},
): FactoryProvider {
	return {
		provide: APP_CORE_HTTP_INTERCEPTOR,
		useFactory: (injector: Injector) =>
			createDefaultAuthHttpInterceptor(injector, options),
		deps: [Injector],
		multi: true,
	};
}
