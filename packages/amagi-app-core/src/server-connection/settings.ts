export interface ConnectionSettings {
	apiBaseUrl: string;
	enabledAuthSources: string[];
	selectedAuthSource: string | null;
}

export function apiBaseUrlError(value: string): string | null {
	if (!value.trim()) return "API Base URL is required.";
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return "API Base URL must be a valid absolute URL.";
	}
	if (
		url.protocol === "https:" ||
		(url.protocol === "http:" &&
			(url.hostname === "localhost" || url.hostname === "127.0.0.1"))
	)
		return null;
	return "API Base URL must use https://, http://localhost, or http://127.0.0.1.";
}

export function normalizeApiBaseUrl(value: string): string {
	const trimmed = value.trim();
	if (trimmed.length === 0) {
		return "";
	}

	return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

export function normalizeConnection(
	settings: ConnectionSettings,
): ConnectionSettings {
	const enabledAuthSources = Array.from(
		new Set(
			(Array.isArray(settings.enabledAuthSources)
				? settings.enabledAuthSources
				: []
			)
				.filter((source): source is string => typeof source === "string")
				.map((source) => source.trim())
				.filter((source) => source.length > 0),
		),
	);
	const selectedAuthSource = (() => {
		const selected =
			typeof settings.selectedAuthSource === "string"
				? settings.selectedAuthSource.trim()
				: null;
		if (selected && enabledAuthSources.includes(selected)) {
			return selected;
		}
		return enabledAuthSources[0] ?? null;
	})();
	return {
		apiBaseUrl: normalizeApiBaseUrl(
			typeof settings.apiBaseUrl === "string" ? settings.apiBaseUrl : "",
		),
		enabledAuthSources,
		selectedAuthSource,
	};
}

export function isConnectionConfigured(
	settings: Pick<ConnectionSettings, "apiBaseUrl" | "enabledAuthSources">,
): boolean {
	return (
		settings.apiBaseUrl.trim().length > 0 &&
		settings.enabledAuthSources.length > 0
	);
}
