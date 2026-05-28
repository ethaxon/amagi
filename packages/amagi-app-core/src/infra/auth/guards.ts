import type { Injector } from "injection-js";
import { resolveAppCoreHostConfig } from "../app";
import {
	APP_CORE_SETTINGS_SERVICE,
	type SettingsService,
} from "../settings/service";
import { isAppCoreClientSettingsConfigured } from "../settings/utils";
import { APP_CORE_AUTH_SERVICE, type AuthService } from "./service";

function getGuardServices(injector: Injector) {
	return {
		authService: injector.get<AuthService>(APP_CORE_AUTH_SERVICE),
		settingsService: injector.get<SettingsService>(APP_CORE_SETTINGS_SERVICE),
	};
}

export async function redirectAuthenticatedUsers(injector: Injector) {
	const { authService, settingsService } = getGuardServices(injector);
	const settings = await settingsService.whenSettingsReady();
	if (!isAppCoreClientSettingsConfigured(settings)) {
		return null;
	}

	return (await authService.whenAuthenticatedReady())
		? resolveAppCoreHostConfig(injector).authenticatedHomePath
		: null;
}

export async function requireAuthenticatedRoute(injector: Injector) {
	const { authService, settingsService } = getGuardServices(injector);
	const settings = await settingsService.whenSettingsReady();
	if (!isAppCoreClientSettingsConfigured(settings)) {
		return "/client-settings";
	}

	return (await authService.whenAuthenticatedReady()) ? null : "/welcome";
}

export async function resolveAuthCallbackRedirect(injector: Injector) {
	const { authService } = getGuardServices(injector);

	return (await authService.whenAuthenticatedReady())
		? resolveAppCoreHostConfig(injector).authenticatedHomePath
		: "/welcome";
}
