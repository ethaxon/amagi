import type { ManualSyncStatus } from "@ethaxon/amagi-app-core/infra/manual-sync";
import type {
	ClientLogLevel,
	ClientSettingsV1,
} from "@ethaxon/amagi-app-core/infra/settings";

export type ExtensionConfig = ClientSettingsV1;

export type ExtensionConfigValidationResult =
	| {
			isValid: true;
			config: ExtensionConfig;
	  }
	| {
			isValid: false;
			message: string;
	  };

export interface ExtensionViewState {
	status: ExtensionViewStateStatus;
	message: string;
	previewSummary: {
		serverToLocal: number;
		localToServerAccepted: number;
		conflicts: number;
	} | null;
}

export const ExtensionViewStateStatus = {
	Idle: "idle",
	Error: "error",
} as const;

export type ExtensionViewStateStatus =
	| (typeof ExtensionViewStateStatus)[keyof typeof ExtensionViewStateStatus]
	| ManualSyncStatus;

export const ExtensionAuthStateStatus = {
	Authenticated: "authenticated",
	Unauthenticated: "unauthenticated",
	Error: "error",
} as const;

export type ExtensionAuthStateStatus =
	(typeof ExtensionAuthStateStatus)[keyof typeof ExtensionAuthStateStatus];

export interface ExtensionAuthState {
	status: ExtensionAuthStateStatus;
	message: string;
	displayName: string | null;
	subject: string | null;
}

export const EXTENSION_CONFIG_KEY = "amagi.extension.config";

export const defaultExtensionConfig: ExtensionConfig = {
	apiBaseUrl: "http://127.0.0.1:7800",
	enabledAuthSources: ["default"],
	selectedAuthSource: "default",
	logLevel: "info",
};

export const defaultExtensionViewState: ExtensionViewState = {
	status: ExtensionViewStateStatus.Idle,
	message: "manual sync is idle",
	previewSummary: null,
};

const ALLOWED_LOG_LEVELS: readonly ClientLogLevel[] = [
	"error",
	"warn",
	"info",
	"debug",
	"trace",
];

export function selectedOidcSource(config: ExtensionConfig): string {
	if (config.selectedAuthSource?.trim()) {
		return config.selectedAuthSource.trim();
	}
	return config.enabledAuthSources[0]?.trim() ?? "";
}

export function validateExtensionConfig(
	config: ExtensionConfig,
): ExtensionConfigValidationResult {
	const apiBaseUrl = config.apiBaseUrl.trim();
	const enabledAuthSources = (config.enabledAuthSources ?? [])
		.map((source) => source.trim())
		.filter((source) => source.length > 0);
	const selectedRaw = (config.selectedAuthSource ?? "").trim();
	const selectedAuthSource = selectedRaw.length > 0 ? selectedRaw : null;
	const logLevel: ClientLogLevel = ALLOWED_LOG_LEVELS.includes(config.logLevel)
		? config.logLevel
		: "info";

	if (!apiBaseUrl) {
		return {
			isValid: false,
			message: "API Base URL is required.",
		};
	}

	let parsedUrl: URL;
	try {
		parsedUrl = new URL(apiBaseUrl);
	} catch {
		return {
			isValid: false,
			message: "API Base URL must be a valid absolute URL.",
		};
	}

	if (parsedUrl.protocol === "https:") {
		// Allowed for future self-hosted deployments.
	} else if (
		parsedUrl.protocol === "http:" &&
		(parsedUrl.hostname === "localhost" || parsedUrl.hostname === "127.0.0.1")
	) {
		// Allowed for local development smoke paths.
	} else {
		return {
			isValid: false,
			message:
				"API Base URL must use https://, http://localhost, or http://127.0.0.1.",
		};
	}

	if (enabledAuthSources.length === 0) {
		return {
			isValid: false,
			message: "At least one auth source must be enabled.",
		};
	}

	const normalizedSelected =
		selectedAuthSource && enabledAuthSources.includes(selectedAuthSource)
			? selectedAuthSource
			: enabledAuthSources[0];

	return {
		isValid: true,
		config: {
			apiBaseUrl,
			enabledAuthSources,
			selectedAuthSource: normalizedSelected,
			logLevel,
		},
	};
}

interface LegacyExtensionConfig {
	apiBaseUrl?: string;
	oidcSource?: string;
	enabledAuthSources?: string[];
	selectedAuthSource?: string | null;
	logLevel?: ClientLogLevel;
	devBearerToken?: unknown;
}

function migrateLegacyExtensionConfig(
	raw: LegacyExtensionConfig,
): ExtensionConfig {
	const apiBaseUrl =
		typeof raw.apiBaseUrl === "string"
			? raw.apiBaseUrl
			: defaultExtensionConfig.apiBaseUrl;
	let enabledAuthSources = Array.isArray(raw.enabledAuthSources)
		? raw.enabledAuthSources.filter(
				(source): source is string => typeof source === "string",
			)
		: [];
	let selectedAuthSource: string | null =
		typeof raw.selectedAuthSource === "string" ? raw.selectedAuthSource : null;
	if (enabledAuthSources.length === 0 && typeof raw.oidcSource === "string") {
		const legacy = raw.oidcSource.trim();
		if (legacy) {
			enabledAuthSources = [legacy];
			selectedAuthSource = selectedAuthSource ?? legacy;
		}
	}
	if (enabledAuthSources.length === 0) {
		enabledAuthSources = [...defaultExtensionConfig.enabledAuthSources];
		selectedAuthSource =
			selectedAuthSource ?? defaultExtensionConfig.selectedAuthSource;
	}
	const logLevel: ClientLogLevel = ALLOWED_LOG_LEVELS.includes(
		raw.logLevel as ClientLogLevel,
	)
		? (raw.logLevel as ClientLogLevel)
		: defaultExtensionConfig.logLevel;
	return {
		apiBaseUrl,
		enabledAuthSources,
		selectedAuthSource,
		logLevel,
	};
}

export async function loadExtensionConfig(storageArea: {
	get(
		keys?: string | string[] | Record<string, unknown> | null,
	): Promise<Record<string, unknown>>;
}): Promise<ExtensionConfig> {
	const stored = await storageArea.get(EXTENSION_CONFIG_KEY);
	const config = stored[EXTENSION_CONFIG_KEY];
	if (typeof config !== "object" || config === null) {
		return { ...defaultExtensionConfig };
	}
	return migrateLegacyExtensionConfig(config as LegacyExtensionConfig);
}

export async function saveExtensionConfig(
	storageArea: {
		set(items: Record<string, unknown>): Promise<void>;
	},
	config: ExtensionConfig,
): Promise<void> {
	await storageArea.set({ [EXTENSION_CONFIG_KEY]: config });
}
