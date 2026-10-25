import { type } from "arktype";
import { SyncApiError } from "./errors";
import type { LocalSyncDependencies } from "./local-bookmark-sync";
import { applyAndAckSyncPlan } from "./plan-execution";
import { type SyncPreset, syncPresetSchema } from "./preset";
import { previewScheduledSync } from "./preview";
import { isScheduleIntervalMinutes, ScheduleIntervalMinutes } from "./profile";
import { savePendingPlan } from "./storage";

export const SyncScanStatus = {
	Idle: "idle",
	SignInRequired: "sign_in_required",
	PresetRequired: "preset_required",
	Ok: "ok",
	Error: "error",
} as const;

export type SyncScanStatus =
	(typeof SyncScanStatus)[keyof typeof SyncScanStatus];

/**
 * Schedules comparisons of the current trees using the saved sync preset.
 */
export interface ScheduledSyncClient {
	readStatus(): Promise<ScheduledSyncState>;
	scanNow(): Promise<ScheduledSyncState>;
	updateSchedule(schedule: SyncSchedule): Promise<ScheduledSyncState>;
}

// Route well-formed requests to the scheduler so it can explain invalid intervals.
export const syncScheduleInputSchema = type({
	enabled: "boolean",
	"autoApply?": "boolean | undefined",
	"preset?": syncPresetSchema.or("undefined"),
	intervalMinutes: "number",
});
const syncScheduleSchema = syncScheduleInputSchema.and({
	intervalMinutes: type("number").narrow(isScheduleIntervalMinutes),
});

const summarySchema = type({
	lastScanAt: "string | null",
	plannedChanges: "number.integer >= 0",
	openConflicts: "number.integer >= 0",
	status: type.enumerated(...Object.values(SyncScanStatus)),
	lastError: "string | null",
});

const statusSchema = syncScheduleSchema.and(summarySchema);
export type SyncSchedule = typeof syncScheduleSchema.infer;
export type SyncScanSummary = typeof summarySchema.infer;
export type ScheduledSyncState = typeof statusSchema.infer;

export const defaultSyncSchedule: SyncSchedule = {
	enabled: false,
	intervalMinutes: ScheduleIntervalMinutes.Default,
};

export const emptySyncScanSummary: SyncScanSummary = {
	lastScanAt: null,
	plannedChanges: 0,
	openConflicts: 0,
	status: SyncScanStatus.Idle,
	lastError: null,
};

/** The parsers read what crossed a storage or message boundary. */
export function parseSyncSchedule(value: unknown): SyncSchedule | null {
	const parsed = syncScheduleSchema(value);
	return parsed instanceof type.errors
		? null
		: {
				enabled: parsed.enabled,
				intervalMinutes: parsed.intervalMinutes,
				autoApply: parsed.autoApply,
				preset: parsed.preset,
			};
}

export function parseSyncScanSummary(value: unknown): SyncScanSummary | null {
	const parsed = summarySchema(value);
	return parsed instanceof type.errors ? null : parsed;
}

export function parseScheduledSyncState(
	value: unknown,
): ScheduledSyncState | null {
	const parsed = statusSchema(value);
	return parsed instanceof type.errors ? null : parsed;
}

export async function runScheduledSync({
	sync,
	preset,
	autoApply,
}: {
	sync: LocalSyncDependencies;
	preset: SyncPreset;
	autoApply: boolean;
}): Promise<{ plannedChanges: number; openConflicts: number }> {
	const { binding, directionOverride, selection } = preset;
	let prepareIfReady = autoApply;
	if (autoApply) {
		const pending = (await sync.storage.loadState()).pendingPlans[binding.id];
		if (pending) {
			const prior = await sync.api
				.getSyncPlan({ planId: pending.planId })
				.catch((error: unknown) => {
					if (error instanceof SyncApiError && error.code === "plan_not_found")
						return null;
					throw error;
				});
			if (!prior || prior.status === "expired" || prior.status === "acked") {
				await savePendingPlan(sync.storage, binding.id, null);
			} else if (!pending.automatic) {
				// A manual draft belongs to its reviewer.
				prepareIfReady = false;
			} else if (prior.status === "applied") {
				// Resume this task's own writes before comparing again.
				await applyAndAckSyncPlan({
					...sync,
					binding,
					planId: pending.planId,
				});
				prepareIfReady = false;
			}
		}
	}
	const { plannedChanges, openConflicts, planId } = await previewScheduledSync({
		...sync,
		binding,
		directionOverride,
		selection,
		prepareIfReady,
	});
	if (!prepareIfReady || openConflicts || !planId)
		return { plannedChanges, openConflicts };
	await applyAndAckSyncPlan({ ...sync, binding, planId });
	return { plannedChanges: 0, openConflicts: 0 };
}
