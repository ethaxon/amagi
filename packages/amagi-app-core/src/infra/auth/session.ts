export interface AuthSourceSessionSignals {
	source: string;
	displayName: string;
	subject: string | null;
	authorizationHeader: string | null;
	syncSettled: boolean;
	syncInFlight: boolean;
	loginInFlight: boolean;
	lastSyncError: string | null;
}
