import { useAtomValue } from "jotai";
import type { Atom } from "jotai/vanilla";
import { useAppCoreInjection } from "../app";
import { APP_CORE_ENDPOINTS_SERVICE, type EndpointsService } from "./service";

export function useAppCoreEndpointsService(): EndpointsService {
	return useAppCoreInjection(APP_CORE_ENDPOINTS_SERVICE);
}

function useEndpointsAtomValue<T>(
	selector: (service: EndpointsService) => Atom<T>,
): T {
	const service = useAppCoreEndpointsService();
	return useAtomValue(selector(service), { store: service.store });
}

export function useAppCoreEndpointSnapshot() {
	return useEndpointsAtomValue((service) => service.snapshotBridgeAtom);
}

export function useAppCoreConnectionStatus() {
	return useEndpointsAtomValue((service) => service.connectionStatusAtom);
}

export function useAppCoreConnectionMessage() {
	return useEndpointsAtomValue((service) => service.connectionMessageAtom);
}
