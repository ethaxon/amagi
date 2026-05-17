import type { InjectionToken } from "injection-js";
import { InjectionToken as InjectionTokenCtor } from "injection-js";
import { useAppCoreInjector } from "./injector";

export interface AppCoreManualSyncPreviewSummary {
	serverToLocal: number;
	localToServerAccepted: number;
	conflicts: number;
}

export interface AppCoreManualSyncState {
	status: string;
	message: string;
	previewSummary: AppCoreManualSyncPreviewSummary | null;
}

export interface AppCoreManualSyncClient {
	readState(): Promise<AppCoreManualSyncState>;
	runPreview(): Promise<AppCoreManualSyncState>;
	runApply(): Promise<AppCoreManualSyncState>;
}

export const APP_CORE_MANUAL_SYNC_CLIENT: InjectionToken<AppCoreManualSyncClient> =
	new InjectionTokenCtor<AppCoreManualSyncClient>(
		"APP_CORE_MANUAL_SYNC_CLIENT",
	);

export function useOptionalAppCoreManualSyncClient(): AppCoreManualSyncClient | null {
	return useAppCoreInjector().get(APP_CORE_MANUAL_SYNC_CLIENT, null);
}
