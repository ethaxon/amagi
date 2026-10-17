import type { TokenSetAuthSnapshot } from "@securitydept/token-set-context-client/orchestration";
import type { EndpointsSnapshot } from "../endpoints/core";
import type { AuthSourceSessionSignals } from "./session";

export interface HandleSessionState {
	source: string;
	snapshot: TokenSetAuthSnapshot | null;
	authorizationHeader: string | null;
}

export function deriveSessionSignals(options: {
	source: string;
	endpointSnapshot: EndpointsSnapshot | null;
	handleState: HandleSessionState;
	syncSettled: boolean;
	syncInFlight: boolean;
	loginInFlight: boolean;
	lastSyncError: string | null;
}): AuthSourceSessionSignals {
	const {
		source,
		endpointSnapshot,
		handleState,
		syncSettled,
		syncInFlight,
		loginInFlight,
		lastSyncError,
	} = options;
	const principalDisplayName =
		handleState.snapshot?.metadata?.principal?.displayName;
	const normalizedPrincipalDisplayName =
		typeof principalDisplayName === "string" ? principalDisplayName.trim() : "";
	const subject = handleState.snapshot?.metadata?.principal?.subject;
	const displayName =
		endpointSnapshot?.meta?.oidcSources.find((entry) => entry.source === source)
			?.displayName ??
		(normalizedPrincipalDisplayName.length > 0
			? normalizedPrincipalDisplayName
			: null) ??
		source;
	return {
		source,
		displayName,
		subject: typeof subject === "string" ? subject : null,
		authorizationHeader: handleState.authorizationHeader,
		syncSettled,
		syncInFlight,
		loginInFlight,
		lastSyncError,
	};
}
