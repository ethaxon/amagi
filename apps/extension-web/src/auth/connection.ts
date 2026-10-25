import { apiBaseUrlError } from "@ethaxon/amagi-app-core/server-connection/settings";
import {
	APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
	type ClientSettings,
	emptyClientSettings,
	normalizeClientSettings,
} from "@ethaxon/amagi-app-core/settings";
import type { StorageService } from "@ethaxon/amagi-app-core/storage";

export async function loadBackgroundConnection(storage: StorageService) {
	const stored = await storage.local.getJson<ClientSettings>(
		APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
	);
	const settings = normalizeClientSettings(stored ?? emptyClientSettings);
	const error = apiBaseUrlError(settings.apiBaseUrl);
	if (error) throw new Error(error);
	if (!settings.selectedAuthSource)
		throw new Error("At least one auth source must be enabled.");
	const { apiBaseUrl, selectedAuthSource, enabledAuthSources } = settings;
	return { apiBaseUrl, selectedAuthSource, enabledAuthSources };
}
export type BackgroundConnection = Awaited<
	ReturnType<typeof loadBackgroundConnection>
>;
