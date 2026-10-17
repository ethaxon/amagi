import { type Accessor, createMemo } from "solid-js";
import { useAppServices } from "../app/services-context";
import { useObservable } from "../utils/rx";
import {
	type ConnectionStatus,
	type EndpointsSnapshot,
	isUnreachableEndpointsSnapshot,
} from "./core";
import type { EndpointsService } from "./service";

export function useAppCoreEndpointsService(): EndpointsService {
	return useAppServices().endpoints;
}

export function useAppCoreEndpointSnapshot(): Accessor<EndpointsSnapshot> {
	const service = useAppCoreEndpointsService();
	return useObservable(service.snapshot$);
}

export function useAppCoreConnectionStatus(): Accessor<ConnectionStatus> {
	const snapshot = useAppCoreEndpointSnapshot();
	return createMemo(() => snapshot().connectionStatus);
}

export function useAppCoreConnectionMessage(): Accessor<string | null> {
	const snapshot = useAppCoreEndpointSnapshot();
	return createMemo(() => {
		const current = snapshot();
		return isUnreachableEndpointsSnapshot(current)
			? current.connectionMessage
			: null;
	});
}
