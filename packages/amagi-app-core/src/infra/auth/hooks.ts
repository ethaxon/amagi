import { useAtomValue } from "jotai";
import type { Atom } from "jotai/vanilla";
import { use } from "react";
import { useAppCoreInjection } from "../app";
import { APP_CORE_AUTH_SERVICE, type AuthService } from "./service";

export function useAppCoreAuthService(): AuthService {
	return useAppCoreInjection(APP_CORE_AUTH_SERVICE);
}

function useAuthAtomValue<T>(selector: (service: AuthService) => Atom<T>): T {
	const service = useAppCoreAuthService();
	const value = useAtomValue(selector(service), { store: service.store });
	return value instanceof Promise ? use(value) : value;
}

export function useAppCoreAuthSessions() {
	return useAuthAtomValue((service) => service.sessionsAtom);
}

export function useAppCoreSelectedAuthSession() {
	return useAuthAtomValue((service) => service.selectedSessionAtom);
}

export function useAppCoreSelectedAuthSessionReady() {
	return useAuthAtomValue((service) => service.selectedSessionReadyAtom);
}

export function useAppCoreUsableAuthorizationHeader() {
	return useAuthAtomValue((service) => service.usableAuthorizationHeaderAtom);
}

export function useAppCoreIsAuthenticated() {
	return useAuthAtomValue((service) => service.isAuthenticatedAtom);
}
