import { type ClientMeta, ConnectionStatus } from "../auth/client-meta";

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

export function areEndpointsSnapshotsEqual(
	left: EndpointsSnapshot,
	right: EndpointsSnapshot,
): boolean {
	return (
		left.apiBaseUrl === right.apiBaseUrl &&
		left.meta === right.meta &&
		left.connectionStatus === right.connectionStatus &&
		left.connectionMessage === right.connectionMessage
	);
}

export function isEndpointsSnapshotAvailable(
	snapshot: EndpointsSnapshot,
): snapshot is EndpointsSnapshot & { meta: ClientMeta } {
	return (
		snapshot.connectionStatus === ConnectionStatus.Reachable &&
		snapshot.meta !== null
	);
}
