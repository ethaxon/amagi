import { type ClientMeta, ConnectionStatus } from "./core";

export interface EndpointsSnapshot {
	apiBaseUrl: string;
	meta: ClientMeta | null;
	connectionStatus: ConnectionStatus;
	connectionMessage: string | null;
}

export function createInitialEndpointsSnapshot(
	apiBaseUrl: string,
): EndpointsSnapshot {
	return {
		apiBaseUrl: apiBaseUrl.trim(),
		meta: null,
		connectionStatus: ConnectionStatus.Unknown,
		connectionMessage: null,
	};
}

export function isEndpointsSnapshotAvailable(
	snapshot: EndpointsSnapshot,
): snapshot is EndpointsSnapshot & { meta: ClientMeta } {
	return (
		snapshot.connectionStatus === ConnectionStatus.Reachable &&
		snapshot.meta !== null
	);
}

export function normalizeEndpointsSnapshot(
	snapshot: EndpointsSnapshot,
): EndpointsSnapshot {
	return {
		...snapshot,
		apiBaseUrl: snapshot.apiBaseUrl.trim(),
	};
}
