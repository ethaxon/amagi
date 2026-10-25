import type { SyncDirection } from "./preset";
export const SyncProfileMode = {
	Manual: "manual",
	Scheduled: "scheduled",
} as const;

export type SyncProfileMode =
	(typeof SyncProfileMode)[keyof typeof SyncProfileMode];

/** How often, in minutes, a scheduled profile may be checked. */
export const ScheduleIntervalMinutes = {
	Min: 5,
	Max: 1440,
	Default: 30,
} as const;

export function isScheduleIntervalMinutes(value: number): boolean {
	return (
		Number.isInteger(value) &&
		value >= ScheduleIntervalMinutes.Min &&
		value <= ScheduleIntervalMinutes.Max
	);
}

export const SyncConflictPolicy = {
	Manual: "manual",
} as const;

export type SyncConflictPolicy =
	(typeof SyncConflictPolicy)[keyof typeof SyncConflictPolicy];

export const SyncRuleAction = {
	Include: "include",
	Exclude: "exclude",
	Readonly: "readonly",
} as const;

export type SyncRuleAction =
	(typeof SyncRuleAction)[keyof typeof SyncRuleAction];

export const SyncRuleMatcherType = {
	LibraryKind: "library_kind",
	FolderId: "folder_id",
	FolderPath: "folder_path",
	Tag: "tag",
} as const;

export type SyncRuleMatcherType =
	(typeof SyncRuleMatcherType)[keyof typeof SyncRuleMatcherType];

export interface SyncProfileRuleView {
	id: string;
	ruleOrder: number;
	action: SyncRuleAction;
	matcherType: SyncRuleMatcherType;
	matcherValue: string;
	options: Record<string, unknown>;
}

export interface SyncProfileTargetView {
	id: string;
	platform: string | null;
	spokeType: string | null;
	spokeId: string | null;
	browserFamily: string | null;
	peerId: string | null;
}

export interface SyncProfileView {
	id: string;
	name: string;
	mode: SyncProfileMode;
	/** Set only while the profile is scheduled. */
	scheduleIntervalMinutes: number | null;
	defaultDirection: SyncDirection;
	conflictPolicy: SyncConflictPolicy;
	enabled: boolean;
	rules: SyncProfileRuleView[];
}
export interface SyncProfileDetailView extends SyncProfileView {
	targets: SyncProfileTargetView[];
}

export interface MatchedSyncProfileView {
	id: string;
	name: string;
	enabled: boolean;
	isSelectedDefault: boolean;
}
