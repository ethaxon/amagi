import type { ReadableSignalTrait } from "@securitydept/client";
import type { AuthSnapshot } from "@securitydept/token-set-context-client/orchestration";
import { Observable } from "rxjs";
import type { EndpointsSnapshot } from "../endpoints/service";
import { AuthSourceSessionStatus, type AuthSourceSessionView } from "./session";

export const AuthSourceRuntimePhase = {
	Idle: "idle",
	Synchronizing: "synchronizing",
	Ready: "ready",
	Authenticating: "authenticating",
	Error: "error",
} as const;

export type AuthSourceRuntimePhase =
	(typeof AuthSourceRuntimePhase)[keyof typeof AuthSourceRuntimePhase];

export interface AuthSourceRuntimeState {
	phase: AuthSourceRuntimePhase;
	message: string | null;
}

export interface HandleSessionState {
	source: string;
	snapshot: AuthSnapshot | null;
	authorizationHeader: string | null;
}

export function createIdleRuntimeState(): AuthSourceRuntimeState {
	return {
		phase: AuthSourceRuntimePhase.Idle,
		message: null,
	};
}

/**
 * Bridge an SDK `ReadableSignalTrait` to an RxJS Observable.
 *
 * The observable emits the current value immediately on subscribe, then
 * emits whenever the SDK signal value changes. Completes on unsubscribe.
 */
export function signalToObservable<T>(
	source: ReadableSignalTrait<T>,
): Observable<T> {
	return new Observable<T>((subscriber) => {
		subscriber.next(source.get());
		const unsubscribe = source.subscribe(() => {
			subscriber.next(source.get());
		});
		return () => unsubscribe();
	});
}

export function deriveSessionView(options: {
	source: string;
	endpointSnapshot: EndpointsSnapshot | null;
	handleState: HandleSessionState;
	runtimeState: AuthSourceRuntimeState;
}): AuthSourceSessionView {
	const { source, endpointSnapshot, handleState, runtimeState } = options;
	const displayName =
		endpointSnapshot?.meta?.oidcSources.find((entry) => entry.source === source)
			?.displayName ??
		readPrincipalDisplayName(handleState.snapshot) ??
		source;
	const authenticated = handleState.snapshot !== null;

	if (authenticated) {
		return {
			source,
			displayName,
			status: AuthSourceSessionStatus.Authenticated,
			subject: readSubject(handleState.snapshot),
			message: null,
			authorizationHeader: handleState.authorizationHeader,
		};
	}

	if (runtimeState.phase === AuthSourceRuntimePhase.Authenticating) {
		return {
			source,
			displayName,
			status: AuthSourceSessionStatus.Authenticating,
			subject: null,
			message: null,
			authorizationHeader: null,
		};
	}

	if (runtimeState.phase === AuthSourceRuntimePhase.Error) {
		return {
			source,
			displayName,
			status: AuthSourceSessionStatus.Error,
			subject: null,
			message: runtimeState.message,
			authorizationHeader: null,
		};
	}

	if (runtimeState.phase === AuthSourceRuntimePhase.Ready) {
		return {
			source,
			displayName,
			status: AuthSourceSessionStatus.Unauthenticated,
			subject: null,
			message: null,
			authorizationHeader: null,
		};
	}

	return {
		source,
		displayName,
		status: AuthSourceSessionStatus.Unknown,
		subject: null,
		message: null,
		authorizationHeader: null,
	};
}

function readPrincipalDisplayName(
	snapshot: AuthSnapshot | null | undefined,
): string | null {
	const displayName = snapshot?.metadata?.principal?.displayName;
	if (typeof displayName !== "string") {
		return null;
	}

	const normalizedDisplayName = displayName.trim();
	return normalizedDisplayName.length > 0 ? normalizedDisplayName : null;
}

function readSubject(snapshot: AuthSnapshot | null): string | null {
	if (!snapshot) {
		return null;
	}

	const metadata = (
		snapshot as { metadata?: { principal?: { subject?: unknown } } }
	).metadata;
	const subject = metadata?.principal?.subject;
	return typeof subject === "string" ? subject : null;
}
