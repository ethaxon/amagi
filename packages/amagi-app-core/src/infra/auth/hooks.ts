import { useAtomValue } from "jotai";
import type { Atom } from "jotai/vanilla";
import { useAppCoreInjection } from "../app";
import { APP_CORE_AUTH_SERVICE, type AuthService } from "./service";

export function useAppCoreAuthService(): AuthService {
	return useAppCoreInjection(APP_CORE_AUTH_SERVICE);
}

function useAuthAtomValue<T>(selector: (service: AuthService) => Atom<T>): T {
	const service = useAppCoreAuthService();
	return useAtomValue(selector(service), { store: service.store });
}

export function useAppCoreAuthSessions() {
	return useAuthAtomValue((service) => service.sessionsBridgeAtom);
}

export function useAppCoreSelectedAuthSession() {
	return useAuthAtomValue((service) => service.selectedSessionBridgeAtom);
}

export function useAppCoreUsableAuthorizationHeader() {
	return useAuthAtomValue(
		(service) => service.usableAuthorizationHeaderBridgeAtom,
	);
}

export function useAppCoreIsAuthenticated() {
	return useAuthAtomValue((service) => service.isAuthenticatedBridgeAtom);
}
