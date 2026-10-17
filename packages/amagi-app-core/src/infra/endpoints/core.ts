import type { HttpService } from "../http";
import { normalizeSettingsApiBaseUrl } from "../settings/core";

export const ConnectionStatus = {
	Unknown: "unknown",
	Checking: "checking",
	Reachable: "reachable",
	Unreachable: "unreachable",
} as const;
export type ConnectionStatus =
	(typeof ConnectionStatus)[keyof typeof ConnectionStatus];

export interface ReachableEndpointsSnapshot {
	apiBaseUrl: string;
	meta: ClientMeta;
	connectionStatus: (typeof ConnectionStatus)["Reachable"];
	connectionMessage?: never;
}

export interface UnreachableEndpointsSnapshot {
	apiBaseUrl: string;
	meta?: never;
	connectionStatus: (typeof ConnectionStatus)["Unreachable"];
	connectionMessage: string | null;
}

export interface CheckingEndpointsSnapshot {
	apiBaseUrl: string;
	meta?: never;
	connectionStatus: (typeof ConnectionStatus)["Checking"];
	connectionMessage?: never;
}

export interface UnknownEndpointsSnapshot {
	apiBaseUrl: string;
	meta?: never;
	connectionStatus: (typeof ConnectionStatus)["Unknown"];
	connectionMessage?: never;
}

export type DeterminedEndpointsSnapshot =
	| ReachableEndpointsSnapshot
	| UnreachableEndpointsSnapshot;

export type UndeterminedEndpointsSnapshot =
	| CheckingEndpointsSnapshot
	| UnknownEndpointsSnapshot;

export type EndpointsSnapshot =
	| DeterminedEndpointsSnapshot
	| UndeterminedEndpointsSnapshot;

export function createInitialEndpointsSnapshot(
	apiBaseUrl: string,
): UnknownEndpointsSnapshot {
	return {
		apiBaseUrl: normalizeSettingsApiBaseUrl(apiBaseUrl),
		connectionStatus: ConnectionStatus.Unknown,
	};
}

export function createCheckingEndpointsSnapshot(
	apiBaseUrl: string,
): CheckingEndpointsSnapshot {
	return {
		apiBaseUrl: normalizeSettingsApiBaseUrl(apiBaseUrl),
		connectionStatus: ConnectionStatus.Checking,
	};
}

export function createUnreachableEndpointsSnapshotWithEmptyApiBaseUrl(
	apiBaseUrl: string,
): UnreachableEndpointsSnapshot {
	return {
		apiBaseUrl: normalizeSettingsApiBaseUrl(apiBaseUrl),
		connectionStatus: ConnectionStatus.Unreachable,
		connectionMessage: "API base URL is empty",
	};
}

export function isEndpointsSnapshotDetermined(
	snapshot: EndpointsSnapshot,
): snapshot is DeterminedEndpointsSnapshot {
	return (
		snapshot.connectionStatus === ConnectionStatus.Reachable ||
		snapshot.connectionStatus === ConnectionStatus.Unreachable
	);
}

export function isReachableEndpointsSnapshot(
	snapshot: EndpointsSnapshot,
): snapshot is ReachableEndpointsSnapshot {
	return snapshot.connectionStatus === ConnectionStatus.Reachable;
}

export function isUnreachableEndpointsSnapshot(
	snapshot: EndpointsSnapshot,
): snapshot is UnreachableEndpointsSnapshot {
	return snapshot.connectionStatus === ConnectionStatus.Unreachable;
}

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

export interface FetchClientMetaOptions {
	baseUrl: string;
	httpService: HttpService;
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

export async function fetchClientMeta(
	options: FetchClientMetaOptions,
): Promise<ClientMeta> {
	const base = normalizeSettingsApiBaseUrl(options.baseUrl);
	const url = new URL("api/client/meta", base);
	let response: Response;
	try {
		response = await options.httpService.request({
			url: "api/client/meta",
			apiBaseUrl: base,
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
