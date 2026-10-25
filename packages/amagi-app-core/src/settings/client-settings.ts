import { type AppearancePreferences, normalizeAppearance } from "../appearance";
import { type DevToolSettings, normalizeDevToolSettings } from "../dev-tools";
import { type IntlPreferences, normalizeIntlPreferences } from "../i18n/locale";
import {
	type ConnectionSettings,
	normalizeConnection,
} from "../server-connection/settings";
import {
	normalizeSpokePreferences,
	type SpokePreferences,
} from "../spoke/preferences";

export type ClientPreferences = AppearancePreferences &
	IntlPreferences &
	SpokePreferences;

export type ClientSettings = ClientPreferences &
	ConnectionSettings &
	DevToolSettings;

export const APP_CORE_CLIENT_SETTINGS_STORAGE_KEY = "amagi.client.settings";

export function defaultClientSettings(apiBaseUrl: string): ClientSettings {
	return {
		apiBaseUrl,
		enabledAuthSources: [],
		selectedAuthSource: null,
		...normalizeDevToolSettings({}),
		...defaultClientPreferences,
	};
}

export const defaultClientPreferences = normalizeClientPreferences({});

export function normalizeClientPreferences(
	stored: Readonly<Partial<Record<keyof ClientPreferences, unknown>>>,
): ClientPreferences {
	return {
		...normalizeIntlPreferences(stored),
		...normalizeAppearance(stored),
		...normalizeSpokePreferences(stored),
	};
}

export function normalizeClientSettings(
	settings: Omit<ClientSettings, keyof ClientPreferences> &
		Partial<ClientPreferences>,
): ClientSettings {
	return {
		...normalizeConnection(settings),
		...normalizeDevToolSettings(settings),
		...normalizeClientPreferences(settings),
	};
}

export const emptyClientSettings = normalizeClientSettings(
	defaultClientSettings(""),
);
