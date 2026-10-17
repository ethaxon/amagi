export const ClientLogLevel = {
	Error: "error",
	Warn: "warn",
	Info: "info",
	Debug: "debug",
	Trace: "trace",
} as const;
export type ClientLogLevel =
	(typeof ClientLogLevel)[keyof typeof ClientLogLevel];

export interface ClientSettingsV1 {
	apiBaseUrl: string;
	enabledAuthSources: string[];
	selectedAuthSource: string | null;
	logLevel: ClientLogLevel;
}

export const CLIENT_SETTINGS_V1_VERSION = 1;

export interface PersistedClientSettingsV1 {
	version: typeof CLIENT_SETTINGS_V1_VERSION;
	settings: ClientSettingsV1;
}

export function normalizeSettingsApiBaseUrl(value: string): string {
	const trimmed = value.trim();
	if (trimmed.length === 0) {
		return "";
	}

	return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

export function defaultClientSettings(apiBaseUrl: string): ClientSettingsV1 {
	return {
		apiBaseUrl,
		enabledAuthSources: [],
		selectedAuthSource: null,
		logLevel: ClientLogLevel.Info,
	};
}
