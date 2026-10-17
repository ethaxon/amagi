import { useAppServices } from "../app";

export * from "./adapter";
export * from "./api";
export * from "./apply-plan";
export * from "./diff";
export * from "./errors";
export * from "./local-tree";
export * from "./normalize";
export * from "./orchestrator";
export * from "./storage";
export * from "./transfer";
export * from "./types";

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

export function useOptionalAppCoreManualSyncClient(): AppCoreManualSyncClient | null {
	return useAppServices().manualSync;
}
