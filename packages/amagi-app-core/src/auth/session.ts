import { type ResourceSnapshot, ResourceStatus } from "@securitydept/client";
import { combineLatest, from, map } from "rxjs";
import type { AmagiAuthClient } from "./client";

export interface AuthSessionState {
	isAuthenticated: boolean;
	subject: string | null;
	loginInFlight: boolean;
	checking: boolean;
	settled: boolean;
	error: string | null;
}
export const emptyAuthSession: AuthSessionState = {
	isAuthenticated: false,
	subject: null,
	loginInFlight: false,
	checking: false,
	settled: false,
	error: null,
};
export function authenticated(snapshot: ResourceSnapshot<boolean>) {
	return (
		(snapshot.status === ResourceStatus.Resolved ||
			snapshot.status === ResourceStatus.Reloading) &&
		snapshot.value
	);
}
export function observeAuthSession(client: AmagiAuthClient) {
	return combineLatest([
		from(client.authSnapshot),
		from(client.isAuthenticated),
		client.loginInFlight$,
	]).pipe(
		map(([snapshot, authenticatedState, loginInFlight]): AuthSessionState => {
			const value =
				snapshot.status === ResourceStatus.Resolved ||
				snapshot.status === ResourceStatus.Reloading
					? snapshot.value
					: null;
			const subject = value?.metadata?.principal?.subject;
			const error =
				snapshot.status === ResourceStatus.Error ||
				snapshot.status === ResourceStatus.LoadingError
					? snapshot.error
					: null;
			return {
				isAuthenticated: authenticated(authenticatedState),
				subject: typeof subject === "string" && subject.trim() ? subject : null,
				loginInFlight,
				checking:
					snapshot.status === ResourceStatus.Loading ||
					snapshot.status === ResourceStatus.Reloading,
				settled:
					snapshot.status !== ResourceStatus.Idle &&
					snapshot.status !== ResourceStatus.Loading,
				error:
					error == null
						? null
						: error instanceof Error
							? error.message
							: String(error),
			};
		}),
	);
}
