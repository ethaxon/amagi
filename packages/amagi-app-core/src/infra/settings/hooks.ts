import { useAtomValue } from "jotai";
import { use } from "react";
import { useAppCoreInjection } from "../app";
import type { ClientSettingsV1 } from "../auth/client-meta";
import { APP_CORE_SETTINGS_SERVICE, type SettingsService } from "./service";

export function useAppCoreSettingsService(): SettingsService {
	return useAppCoreInjection(APP_CORE_SETTINGS_SERVICE);
}

export function useAppCoreSettings(): ClientSettingsV1 {
	const service = useAppCoreSettingsService();
	const settings = useAtomValue(service.settingsAtom, {
		store: service.store,
	});
	return settings instanceof Promise ? use(settings) : settings;
}

export function useAppCoreApiBaseUrl(): string {
	return useAppCoreSettings().apiBaseUrl;
}

export function useAppCoreSelectedAuthSource(): string | null {
	return useAppCoreSettings().selectedAuthSource;
}
