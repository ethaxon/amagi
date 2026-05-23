import {
	ClientLogLevel,
	type ClientSettingsV1,
	defaultClientSettings,
} from "../auth/client-meta";

const allowedLogLevels = new Set<string>(Object.values(ClientLogLevel));

export function normalizeAppCoreClientSettings(
	settings: ClientSettingsV1,
): ClientSettingsV1 {
	const enabledAuthSources = Array.from(
		new Set(
			settings.enabledAuthSources
				.map((source) => source.trim())
				.filter((source) => source.length > 0),
		),
	);
	const selectedAuthSource = (() => {
		const selected = settings.selectedAuthSource?.trim() ?? null;
		if (selected && enabledAuthSources.includes(selected)) {
			return selected;
		}
		return enabledAuthSources[0] ?? null;
	})();
	return {
		apiBaseUrl: settings.apiBaseUrl.trim(),
		enabledAuthSources,
		selectedAuthSource,
		logLevel: allowedLogLevels.has(settings.logLevel)
			? settings.logLevel
			: ClientLogLevel.Info,
	};
}

export function isAppCoreClientSettingsConfigured(
	settings: Pick<ClientSettingsV1, "apiBaseUrl" | "enabledAuthSources">,
): boolean {
	return (
		settings.apiBaseUrl.trim().length > 0 &&
		settings.enabledAuthSources.length > 0
	);
}

export function areAppCoreClientSettingsEqual(
	left: ClientSettingsV1,
	right: ClientSettingsV1,
): boolean {
	return (
		left.apiBaseUrl === right.apiBaseUrl &&
		left.selectedAuthSource === right.selectedAuthSource &&
		left.logLevel === right.logLevel &&
		left.enabledAuthSources.length === right.enabledAuthSources.length &&
		left.enabledAuthSources.every(
			(source, index) => source === right.enabledAuthSources[index],
		)
	);
}

export const emptyClientSettings = normalizeAppCoreClientSettings(
	defaultClientSettings(""),
);
