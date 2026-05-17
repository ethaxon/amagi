import { normalizeBaseUrl } from "./core";

/**
 * Stable enum of remote auth source types surfaced by GET /api/client/meta.
 */
export const ClientOidcSourceType = {
	OidcTokenSet: "oidc-token-set",
} as const;
export type ClientOidcSourceType =
	(typeof ClientOidcSourceType)[keyof typeof ClientOidcSourceType];

export interface ClientOidcSourceMeta {
	source: string;
	displayName: string;
	type: ClientOidcSourceType;
	loginPath: string;
	configProjectionPath: string;
}

export interface ClientMeta {
	service: string;
	defaultOidcSource: string | null;
	oidcSources: ClientOidcSourceMeta[];
}

/**
 * Per-source session lifecycle state surfaced to UI by the shared client runtime.
 */
export const AuthSourceSessionStatus = {
	Unknown: "unknown",
	Unauthenticated: "unauthenticated",
	Authenticating: "authenticating",
	Authenticated: "authenticated",
	Error: "error",
} as const;
export type AuthSourceSessionStatus =
	(typeof AuthSourceSessionStatus)[keyof typeof AuthSourceSessionStatus];

/**
 * Server reachability state surfaced to UI by the shared client runtime.
 */
export const ConnectionStatus = {
	Unknown: "unknown",
	Checking: "checking",
	Reachable: "reachable",
	Unreachable: "unreachable",
} as const;
export type ConnectionStatus =
	(typeof ConnectionStatus)[keyof typeof ConnectionStatus];

/**
 * UI-facing log level enum mirrored from server-side tracing levels.
 */
export const ClientLogLevel = {
	Error: "error",
	Warn: "warn",
	Info: "info",
	Debug: "debug",
	Trace: "trace",
} as const;
export type ClientLogLevel =
	(typeof ClientLogLevel)[keyof typeof ClientLogLevel];

/**
 * v1 of the user-editable client connection settings persisted to local storage.
 *
 * Replaces the legacy ad-hoc `{ apiBaseUrl, oidcSource, devBearerToken }` shape.
 */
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

export function defaultClientSettings(apiBaseUrl: string): ClientSettingsV1 {
	return {
		apiBaseUrl,
		enabledAuthSources: [],
		selectedAuthSource: null,
		logLevel: ClientLogLevel.Info,
	};
}

export interface FetchClientMetaOptions {
	baseUrl: string;
	fetchImpl?: typeof fetch;
	signal?: AbortSignal;
}

export class ClientMetaFetchError extends Error {
	readonly status?: number;
	constructor(message: string, options?: { status?: number; cause?: unknown }) {
		super(message, { cause: options?.cause });
		this.name = "ClientMetaFetchError";
		this.status = options?.status;
	}
}

/**
 * Fetches `/api/client/meta` from the API server. The endpoint is public and
 * never requires bearer authentication.
 */
export async function fetchClientMeta(
	options: FetchClientMetaOptions,
): Promise<ClientMeta> {
	const base = normalizeBaseUrl(options.baseUrl);
	const url = new URL("api/client/meta", base);
	const fetchImpl = options.fetchImpl ?? fetch;
	let response: Response;
	try {
		response = await fetchImpl(url.toString(), {
			method: "GET",
			headers: { accept: "application/json" },
			signal: options.signal,
		});
	} catch (error) {
		throw new ClientMetaFetchError(
			`Unable to reach ${url.toString()}: network error`,
			{ cause: error },
		);
	}
	if (!response.ok) {
		throw new ClientMetaFetchError(
			`Unexpected response ${response.status} from ${url.toString()}`,
			{ status: response.status },
		);
	}
	const payload = (await response.json()) as ClientMeta;
	if (
		!payload ||
		typeof payload !== "object" ||
		!Array.isArray(payload.oidcSources)
	) {
		throw new ClientMetaFetchError(
			`Malformed client meta payload from ${url.toString()}`,
		);
	}
	return payload;
}
