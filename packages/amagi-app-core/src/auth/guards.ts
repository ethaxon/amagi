import type { AppServices } from "../app";
import { isConnectionConfigured } from "../server-connection/settings";

export async function redirectAuthenticatedUsers(services: AppServices) {
	const { auth: authService, settings: settingsService } = services;
	const settings = await settingsService.whenSettingsReady();
	if (!isConnectionConfigured(settings)) {
		return null;
	}

	return (await authService.whenAuthenticatedReady())
		? services.hostConfig.authenticatedHomePath
		: null;
}

export async function requireAuthenticatedRoute(services: AppServices) {
	const { auth: authService, settings: settingsService } = services;
	const settings = await settingsService.whenSettingsReady();
	if (!isConnectionConfigured(settings)) {
		return "/client-settings";
	}

	return (await authService.whenAuthenticatedReady()) ? null : "/welcome";
}

export async function resolveAuthCallbackRedirect(services: AppServices) {
	const { auth: authService } = services;

	return (await authService.whenAuthenticatedReady())
		? services.hostConfig.authenticatedHomePath
		: "/welcome";
}
