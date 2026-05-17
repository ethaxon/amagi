import {
	AuthSourceSessionStatus,
	type ClientRuntime,
	type ClientRuntimeSnapshot,
	type ConnectionStatus,
} from "@ethaxon/amagi-auth-client";
import { useEffect, useSyncExternalStore } from "react";
import { APP_CORE_CLIENT_RUNTIME } from "./host";
import { useAppCoreInjection } from "./injector";

export interface AppCoreAuthSourceOption {
	source: string;
	displayName: string;
}

export function useAppCoreClientRuntime(): ClientRuntime {
	return useAppCoreInjection(APP_CORE_CLIENT_RUNTIME);
}

export function useAppCoreClientRuntimeSnapshot(): ClientRuntimeSnapshot {
	const runtime = useAppCoreClientRuntime();
	return useSyncExternalStore(
		(listener) => runtime.subscribe(() => listener()),
		() => runtime.getSnapshot(),
		() => runtime.getSnapshot(),
	);
}

export function useEnsureAppCoreRuntimeReady() {
	const runtime = useAppCoreClientRuntime();

	useEffect(() => {
		void runtime.refreshMeta();
		void runtime.ensureReady();
	}, [runtime]);
}

export function isClientRuntimeConfigured(
	snapshot: ClientRuntimeSnapshot,
): boolean {
	return (
		snapshot.settings.apiBaseUrl.trim().length > 0 &&
		snapshot.settings.enabledAuthSources.length > 0
	);
}

export function isClientRuntimeAuthenticated(
	snapshot: ClientRuntimeSnapshot,
): boolean {
	const selectedSource = snapshot.currentAuthSelection;
	if (!selectedSource) {
		return false;
	}
	const session = snapshot.sessions[selectedSource];
	return (
		session?.status === AuthSourceSessionStatus.Authenticated &&
		session.authorizationHeader !== null
	);
}

export function selectedRuntimeSession(snapshot: ClientRuntimeSnapshot) {
	const selectedSource = snapshot.currentAuthSelection;
	if (!selectedSource) {
		return null;
	}
	return snapshot.sessions[selectedSource] ?? null;
}

export function availableRuntimeSources(
	snapshot: ClientRuntimeSnapshot,
): AppCoreAuthSourceOption[] {
	const bySource = new Map<string, AppCoreAuthSourceOption>();

	for (const entry of snapshot.meta?.oidcSources ?? []) {
		bySource.set(entry.source, {
			source: entry.source,
			displayName: entry.displayName,
		});
	}

	for (const source of snapshot.settings.enabledAuthSources) {
		if (!bySource.has(source)) {
			bySource.set(source, {
				source,
				displayName: source,
			});
		}
	}

	for (const session of Object.values(snapshot.sessions)) {
		if (!bySource.has(session.source)) {
			bySource.set(session.source, {
				source: session.source,
				displayName: session.displayName,
			});
		}
	}

	return Array.from(bySource.values());
}

export function connectionStatusLabel(status: ConnectionStatus): string {
	switch (status) {
		case "checking":
			return "Checking server";
		case "reachable":
			return "Server reachable";
		case "unreachable":
			return "Server unreachable";
		default:
			return "Server unknown";
	}
}

export function connectionStatusTone(
	status: ConnectionStatus,
): "default" | "secondary" | "destructive" | "outline" {
	switch (status) {
		case "reachable":
			return "default";
		case "unreachable":
			return "destructive";
		case "checking":
			return "secondary";
		default:
			return "outline";
	}
}
