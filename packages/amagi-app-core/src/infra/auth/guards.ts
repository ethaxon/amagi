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

	await authService.waitForSelectedSessionSynchronization();
	return authService.isAuthenticatedSnapshot()
		? resolveAppCoreHostConfig(injector).authenticatedHomePath
		: null;
}

export async function requireAuthenticatedRoute(injector: Injector) {
	const { authService, settingsService } = getGuardServices(injector);
	const settings = await settingsService.whenSettingsReady();
	if (!isAppCoreClientSettingsConfigured(settings)) {
		return "/client-settings";
	}

	await authService.waitForSelectedSessionSynchronization();
	return authService.isAuthenticatedSnapshot() ? null : "/welcome";
}
