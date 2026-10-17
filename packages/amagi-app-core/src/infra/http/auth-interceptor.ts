import type { AuthService } from "../auth/service";
import type { SettingsService } from "../settings/service";
import type {
	HttpInterceptor,
	HttpInterceptorNext,
	HttpResolvedRequest,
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

class DefaultAuthHttpInterceptor implements HttpInterceptor {
	constructor(
		private readonly services: AuthHttpDependencies,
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

		const { settingsService, authService } = this.services;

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
			await authService.whenUsableAuthorizationHeaderReady({
				apiBaseUrl: settingsApiBase.href,
			});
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

interface AuthHttpDependencies {
	settingsService: Pick<SettingsService, "whenSettingsReady">;
	authService: Pick<AuthService, "whenUsableAuthorizationHeaderReady">;
}

export function createDefaultAuthHttpInterceptor(
	services: AuthHttpDependencies,
	options: ProvideDefaultAuthHttpInterceptorOptions = {},
): HttpInterceptor {
	return new DefaultAuthHttpInterceptor(
		services,
		options.protectedPathPrefixes ?? DEFAULT_AUTHENTICATED_API_PATH_PREFIXES,
	);
}
