import type {
	HttpInterceptor,
	HttpInterceptorNext,
	HttpResolvedRequest,
} from "../http/interceptor";
import { normalizeHttpApiBaseUrl } from "../http/request-url";
import type { ClientSettings } from "../settings/client-settings";
import type { AuthService } from "./service";

const DEFAULT_AUTHENTICATED_API_PATH_PREFIXES = [
	"/api/v1/me",
	"/api/v1/assets",
	"/api/v1/audit-events",
	"/api/v1/bookmark-formats",
	"/api/v1/sync-peers",
	"/api/v1/conflicts",
	"/api/v1/spokes",
	"/api/v1/libraries",
	"/api/v1/nodes",
	"/api/v1/search",
	"/api/v1/sync-previews",
	"/api/v1/sync-profiles",
	"/api/v1/vault",
	"/api/v1/sync",
	"/api/v1/auth/webauthn",
	"/api/v1/auth/totp",
	"/api/v1/auth/resource-grants",
] as const;

const VAULT_FACTOR_UNAUTHORIZED_CODES = new Set([
	"webauthn_verification_failed",
	"totp_verification_failed",
]);

export interface AuthHttpInterceptorOptions {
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

		const relativePath = `/${request.resolvedUrl.pathname.slice(settingsApiBase.pathname.length)}`;
		if (
			!this.protectedPathPrefixes.some(
				function matchesProtectedPathPrefix(prefix) {
					return (
						relativePath === prefix || relativePath.startsWith(`${prefix}/`)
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
		const response = await next({
			headers,
		});
		if (response.status === 401) {
			const errorCode = await response
				.clone()
				.json()
				.then((payload: unknown) =>
					typeof payload === "object" &&
					payload !== null &&
					"code" in payload &&
					typeof payload.code === "string"
						? payload.code
						: null,
				)
				.catch(() => null);
			if (!errorCode || !VAULT_FACTOR_UNAUTHORIZED_CODES.has(errorCode)) {
				await authService.handleUnauthorizedResponse?.({
					apiBaseUrl: settingsApiBase.href,
				});
			}
		}
		return response;
	}
}

interface AuthHttpDependencies {
	settingsService: {
		whenSettingsReady(): Promise<Pick<ClientSettings, "apiBaseUrl">>;
	};
	authService: Pick<AuthService, "whenUsableAuthorizationHeaderReady"> &
		Partial<Pick<AuthService, "handleUnauthorizedResponse">>;
}

export function createDefaultAuthHttpInterceptor(
	services: AuthHttpDependencies,
	options: AuthHttpInterceptorOptions = {},
): HttpInterceptor {
	return new DefaultAuthHttpInterceptor(
		services,
		options.protectedPathPrefixes ?? DEFAULT_AUTHENTICATED_API_PATH_PREFIXES,
	);
}
