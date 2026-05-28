import {
	CLIENT_SETTINGS_V1_VERSION,
	ClientLogLevel,
	type ClientSettingsV1,
	defaultClientSettings,
} from "@ethaxon/amagi-app-core/infra/settings";

export interface DashboardConnectionConfig {
	apiBaseUrl: string;
	oidcSource: string;
}

export type DashboardClientSettings = ClientSettingsV1;

export type DashboardClientSettingsValidationResult =
	| {
			isValid: true;
			settings: DashboardClientSettings;
			connection: DashboardConnectionConfig;
	  }
	| {
			isValid: false;
			message: string;
	  };

export type DashboardConnectionValidationResult =
	| {
			isValid: true;
			config: DashboardConnectionConfig;
	  }
	| {
			isValid: false;
			message: string;
	  };

export interface StorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem?(key: string): void;
	clear?(): void;
	key?(index: number): string | null;
	readonly length?: number;
}

export const DASHBOARD_CLIENT_SETTINGS_STORAGE_KEY =
	"amagi.dashboard.client-settings";

export const LEGACY_DASHBOARD_CONNECTION_STORAGE_KEY =
	"amagi.dashboard.dev.connection";

export const defaultDashboardClientSettings: DashboardClientSettings = {
	...defaultClientSettings("http://127.0.0.1:7800"),
	enabledAuthSources: ["default"],
	selectedAuthSource: "default",
	logLevel: ClientLogLevel.Info,
};

export const defaultDashboardConnectionConfig: DashboardConnectionConfig = {
	apiBaseUrl: defaultDashboardClientSettings.apiBaseUrl,
	oidcSource:
		selectedDashboardAuthSource(defaultDashboardClientSettings) ?? "default",
};

export function selectedDashboardAuthSource(
	settings: DashboardClientSettings,
): string | null {
	const selected = settings.selectedAuthSource?.trim() ?? null;
	if (selected && settings.enabledAuthSources.includes(selected)) {
		return selected;
	}
	return settings.enabledAuthSources[0] ?? null;
}

export function dashboardConnectionFromSettings(
	settings: DashboardClientSettings,
): DashboardConnectionConfig | null {
	const oidcSource = selectedDashboardAuthSource(settings);
	if (!oidcSource) {
		return null;
	}
	return {
		apiBaseUrl: settings.apiBaseUrl,
		oidcSource,
	};
}

export function validateDashboardClientSettings(
	settings: DashboardClientSettings,
): DashboardClientSettingsValidationResult {
	const normalizedSettings = normalizeDashboardClientSettings(settings);

	if (!normalizedSettings.apiBaseUrl) {
		return { isValid: false, message: "API Base URL is required." };
	}

	let parsedUrl: URL;
	try {
		parsedUrl = new URL(normalizedSettings.apiBaseUrl);
	} catch {
		return {
			isValid: false,
			message: "API Base URL must be a valid absolute URL.",
		};
	}

	if (
		parsedUrl.protocol !== "https:" &&
		!(
			parsedUrl.protocol === "http:" &&
			(parsedUrl.hostname === "localhost" || parsedUrl.hostname === "127.0.0.1")
		)
	) {
		return {
			isValid: false,
			message:
				"API Base URL must use https://, http://localhost, or http://127.0.0.1.",
		};
	}

	if (normalizedSettings.enabledAuthSources.length === 0) {
		return {
			isValid: false,
			message: "Enable at least one auth source before continuing.",
		};
	}

	const connection = dashboardConnectionFromSettings(normalizedSettings);
	if (!connection) {
		return {
			isValid: false,
			message: "Select an auth source before continuing.",
		};
	}

	return {
		isValid: true,
		settings: normalizedSettings,
		connection,
	};
}

export function validateDashboardConnectionConfig(
	config: DashboardConnectionConfig,
): DashboardConnectionValidationResult {
	const validation = validateDashboardClientSettings({
		...defaultDashboardClientSettings,
		apiBaseUrl: config.apiBaseUrl,
		enabledAuthSources: config.oidcSource.trim() ? [config.oidcSource] : [],
		selectedAuthSource: config.oidcSource.trim() || null,
	});
	if (!validation.isValid) {
		return validation;
	}
	return { isValid: true, config: validation.connection };
}

export function loadDashboardClientSettings(
	storage: StorageLike | undefined,
): DashboardClientSettings {
	if (!storage) {
		return defaultDashboardClientSettings;
	}

	const rawClientSettings = storage.getItem(
		DASHBOARD_CLIENT_SETTINGS_STORAGE_KEY,
	);
	if (rawClientSettings) {
		const parsedClientSettings =
			parseDashboardClientSettings(rawClientSettings);
		if (parsedClientSettings) {
			return parsedClientSettings;
		}
	}

	const rawLegacyConnection = storage.getItem(
		LEGACY_DASHBOARD_CONNECTION_STORAGE_KEY,
	);
	if (!rawLegacyConnection) {
		return defaultDashboardClientSettings;
	}

	return (
		parseLegacyDashboardConnection(rawLegacyConnection) ??
		defaultDashboardClientSettings
	);
}

export function saveDashboardClientSettings(
	storage: StorageLike | undefined,
	settings: DashboardClientSettings,
): void {
	if (!storage) {
		return;
	}

	storage.setItem(
		DASHBOARD_CLIENT_SETTINGS_STORAGE_KEY,
		JSON.stringify({
			version: CLIENT_SETTINGS_V1_VERSION,
			settings: normalizeDashboardClientSettings(settings),
		}),
	);
	storage.removeItem?.(LEGACY_DASHBOARD_CONNECTION_STORAGE_KEY);
}

function parseDashboardClientSettings(
	rawValue: string,
): DashboardClientSettings | null {
	try {
		const parsed = JSON.parse(rawValue) as unknown;
		if (!parsed || typeof parsed !== "object") {
			return null;
		}
		if ("version" in parsed && "settings" in parsed) {
			const persisted = parsed as { settings?: unknown; version?: unknown };
			if (
				persisted.version !== CLIENT_SETTINGS_V1_VERSION ||
				!persisted.settings ||
				typeof persisted.settings !== "object"
			) {
				return null;
			}
			return normalizeDashboardClientSettings(
				persisted.settings as Partial<DashboardClientSettings>,
			);
		}
		return normalizeDashboardClientSettings(
			parsed as Partial<DashboardClientSettings>,
		);
	} catch {
		return null;
	}
}

function parseLegacyDashboardConnection(
	rawValue: string,
): DashboardClientSettings | null {
	try {
		const parsed = JSON.parse(rawValue) as Partial<DashboardConnectionConfig> &
			Record<string, unknown>;
		return migrateLegacyDashboardConnection(parsed);
	} catch {
		return null;
	}
}

function migrateLegacyDashboardConnection(
	parsed: Partial<DashboardConnectionConfig> & Record<string, unknown>,
): DashboardClientSettings {
	const apiBaseUrl =
		typeof parsed.apiBaseUrl === "string"
			? parsed.apiBaseUrl
			: defaultDashboardClientSettings.apiBaseUrl;
	const oidcSource =
		typeof parsed.oidcSource === "string" ? parsed.oidcSource.trim() : "";
	return normalizeDashboardClientSettings({
		...defaultDashboardClientSettings,
		apiBaseUrl,
		enabledAuthSources: oidcSource ? [oidcSource] : [],
		selectedAuthSource: oidcSource || null,
	});
}

function normalizeDashboardClientSettings(
	settings: Partial<DashboardClientSettings>,
): DashboardClientSettings {
	const apiBaseUrl =
		typeof settings.apiBaseUrl === "string"
			? settings.apiBaseUrl.trim()
			: defaultDashboardClientSettings.apiBaseUrl;
	const enabledAuthSources = Array.from(
		new Set(
			(Array.isArray(settings.enabledAuthSources)
				? settings.enabledAuthSources
				: defaultDashboardClientSettings.enabledAuthSources
			)
				.filter((source): source is string => typeof source === "string")
				.map((source) => source.trim())
				.filter(Boolean),
		),
	);
	const selectedCandidate =
		typeof settings.selectedAuthSource === "string"
			? settings.selectedAuthSource.trim() || null
			: settings.selectedAuthSource === null
				? null
				: defaultDashboardClientSettings.selectedAuthSource;
	const logLevel = isClientLogLevel(settings.logLevel)
		? settings.logLevel
		: defaultDashboardClientSettings.logLevel;
	return {
		apiBaseUrl,
		enabledAuthSources,
		selectedAuthSource:
			selectedCandidate && enabledAuthSources.includes(selectedCandidate)
				? selectedCandidate
				: (enabledAuthSources[0] ?? null),
		logLevel,
	};
}

function isClientLogLevel(
	value: unknown,
): value is DashboardClientSettings["logLevel"] {
	return Object.values(ClientLogLevel).includes(
		value as DashboardClientSettings["logLevel"],
	);
}
