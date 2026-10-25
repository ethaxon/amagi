import type { ClientMeta } from "./client-meta";
import { normalizeApiBaseUrl } from "./settings";

export const ConnectionStatus = {
	Unknown: "unknown",
	Checking: "checking",
	Reachable: "reachable",
	Unreachable: "unreachable",
} as const;
export type ConnectionStatus =
	(typeof ConnectionStatus)[keyof typeof ConnectionStatus];

export interface ReachableConnectionSnapshot {
	apiBaseUrl: string;
	meta: ClientMeta;
	connectionStatus: (typeof ConnectionStatus)["Reachable"];
	connectionMessage?: never;
}

export interface UnreachableConnectionSnapshot {
	apiBaseUrl: string;
	meta?: never;
	connectionStatus: (typeof ConnectionStatus)["Unreachable"];
	connectionMessage: string | null;
}

export interface CheckingConnectionSnapshot {
	apiBaseUrl: string;
	meta?: never;
	connectionStatus: (typeof ConnectionStatus)["Checking"];
	connectionMessage?: never;
}

export interface UnknownConnectionSnapshot {
	apiBaseUrl: string;
	meta?: never;
	connectionStatus: (typeof ConnectionStatus)["Unknown"];
	connectionMessage?: never;
}

export type DeterminedConnectionSnapshot =
	| ReachableConnectionSnapshot
	| UnreachableConnectionSnapshot;

export type UndeterminedConnectionSnapshot =
	| CheckingConnectionSnapshot
	| UnknownConnectionSnapshot;

export type ConnectionSnapshot =
	| DeterminedConnectionSnapshot
	| UndeterminedConnectionSnapshot;

export function createInitialConnectionSnapshot(
	apiBaseUrl: string,
): UnknownConnectionSnapshot {
	return {
		apiBaseUrl: normalizeApiBaseUrl(apiBaseUrl),
		connectionStatus: ConnectionStatus.Unknown,
	};
}

export function createCheckingConnectionSnapshot(
	apiBaseUrl: string,
): CheckingConnectionSnapshot {
	return {
		apiBaseUrl: normalizeApiBaseUrl(apiBaseUrl),
		connectionStatus: ConnectionStatus.Checking,
	};
}

export function createUnreachableConnectionSnapshotWithEmptyApiBaseUrl(
	apiBaseUrl: string,
): UnreachableConnectionSnapshot {
	return {
		apiBaseUrl: normalizeApiBaseUrl(apiBaseUrl),
		connectionStatus: ConnectionStatus.Unreachable,
		connectionMessage: "API base URL is empty",
	};
}

export function isConnectionSnapshotDetermined(
	snapshot: ConnectionSnapshot,
): snapshot is DeterminedConnectionSnapshot {
	return (
		snapshot.connectionStatus === ConnectionStatus.Reachable ||
		snapshot.connectionStatus === ConnectionStatus.Unreachable
	);
}

export function isReachableConnectionSnapshot(
	snapshot: ConnectionSnapshot,
): snapshot is ReachableConnectionSnapshot {
	return snapshot.connectionStatus === ConnectionStatus.Reachable;
}

export function isUnreachableConnectionSnapshot(
	snapshot: ConnectionSnapshot,
): snapshot is UnreachableConnectionSnapshot {
	return snapshot.connectionStatus === ConnectionStatus.Unreachable;
}
