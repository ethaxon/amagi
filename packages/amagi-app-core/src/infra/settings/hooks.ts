import { type Accessor, createMemo } from "solid-js";
import { useAppServices } from "../app/services-context";
import { useObservable } from "../utils/rx";
import type { ClientSettingsV1 } from "./core";
import type { SettingsService } from "./service";

export function useAppCoreSettingsService(): SettingsService {
	return useAppServices().settings;
}

export function useAppCoreSettings(): Accessor<ClientSettingsV1> {
	const service = useAppCoreSettingsService();
	return useObservable(service.settings$);
}

export function useAppCoreApiBaseUrl(): Accessor<string> {
	const settings = useAppCoreSettings();
	return createMemo(() => settings().apiBaseUrl);
}

export function useAppCoreSelectedAuthSource(): Accessor<string | null> {
	const settings = useAppCoreSettings();
	return createMemo(() => settings().selectedAuthSource);
}
