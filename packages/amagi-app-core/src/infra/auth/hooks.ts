import type { Accessor } from "solid-js";
import { useAppServices } from "../app/services-context";
import { useObservable } from "../utils/rx";
import type { AmagiAuthClient } from "./client";
import type { AuthService } from "./service";

export function useAppCoreAuthService(): AuthService {
	return useAppServices().auth;
}

export function useAppCoreEnabledAuthClients(): Accessor<
	Record<string, AmagiAuthClient>
> {
	const service = useAppCoreAuthService();
	return useObservable(service.enabledClients$);
}

export function useAppCoreSelectedAuthClient(): Accessor<AmagiAuthClient | null> {
	const service = useAppCoreAuthService();
	return useObservable(service.selectedClient$);
}

export function useAppCoreUsableAuthorizationHeader(): Accessor<string | null> {
	const service = useAppCoreAuthService();
	return useObservable(service.usableAuthorizationHeader$);
}

export function useAppCoreIsAuthenticated(): Accessor<boolean> {
	const service = useAppCoreAuthService();
	return useObservable(service.isAuthenticated$);
}
