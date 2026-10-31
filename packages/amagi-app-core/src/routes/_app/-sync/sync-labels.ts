import {
	AppCoreConflictResolution,
	AppCoreLibraryProjection,
	AppCoreNodeProjection,
	AppCoreProjectionMatch,
	isScheduleIntervalMinutes,
	ScheduleIntervalMinutes,
	SyncProfileMode,
	type SyncProfileRuleView,
	type SyncProfileTargetView,
	SyncRuleAction,
	SyncRuleMatcherType,
} from "../../../api-client";
import type { SimpleMessageKey, Translate } from "../../../i18n";
import { SyncDirection } from "../../../sync";

export const directionLabels: Record<SyncDirection, SimpleMessageKey> = {
	[SyncDirection.Bidirectional]: "sync.bothWays",
	[SyncDirection.Pull]: "sync.cloudToBrowser",
	[SyncDirection.Push]: "sync.browserToCloud",
};

export const directionOptions = [
	SyncDirection.Bidirectional,
	SyncDirection.Pull,
	SyncDirection.Push,
].map((value) => ({ value, label: directionLabels[value] }));

export const modeLabels: Record<SyncProfileMode, SimpleMessageKey> = {
	[SyncProfileMode.Manual]: "sync.manual",
	[SyncProfileMode.Scheduled]: "sync.scheduled",
};

export const modeOrder = [
	SyncProfileMode.Manual,
	SyncProfileMode.Scheduled,
] as const;

export function describeMode(
	profile: {
		mode: SyncProfileMode;
		scheduleIntervalMinutes: number | null;
	},
	t: Translate,
): string {
	return profile.mode === SyncProfileMode.Scheduled
		? t("sync.scheduledEveryMinutesMin", {
				minutes:
					profile.scheduleIntervalMinutes ?? ScheduleIntervalMinutes.Default,
			})
		: modeLabels[profile.mode]
			? t(modeLabels[profile.mode])
			: profile.mode;
}

/** `null` when what was typed is not a whole number of minutes in range. */
export function parseInterval(text: string): number | null {
	const minutes = text.trim() === "" ? Number.NaN : Number(text);
	return isScheduleIntervalMinutes(minutes) ? minutes : null;
}

export function intervalError(t: Translate): string {
	return t("sync.enterMinMaxWholeMinutes", {
		min: ScheduleIntervalMinutes.Min,
		max: ScheduleIntervalMinutes.Max,
	});
}

export const nodeProjectionLabels: Record<
	AppCoreNodeProjection,
	SimpleMessageKey
> = {
	[AppCoreNodeProjection.Include]: "sync.include",
	[AppCoreNodeProjection.Readonly]: "sync.readonly",
	[AppCoreNodeProjection.Exclude]: "sync.exclude",
};

export const libraryProjectionLabels: Record<
	AppCoreLibraryProjection,
	SimpleMessageKey
> = {
	[AppCoreLibraryProjection.Include]: "sync.included",
	[AppCoreLibraryProjection.Readonly]: "sync.readOnly",
	[AppCoreLibraryProjection.Excluded]: "sync.excluded",
};

/** Names the rule that decided, or why none did. */
export function describeMatch(
	matchedBy: AppCoreProjectionMatch,
	rule: SyncProfileRuleView | undefined,
	t: Translate,
): string {
	if (rule) {
		return t("sync.ruleOrderActionMatcherValue", {
			order: rule.ruleOrder,
			action: t(ruleActionLabels[rule.action]).toLowerCase(),
			matcher: t(matcherLabels[rule.matcherType]).toLowerCase(),
			value: rule.matcherValue,
		});
	}
	switch (matchedBy) {
		case AppCoreProjectionMatch.Default:
			return t("sync.noRuleMatches");
		case AppCoreProjectionMatch.VaultExcluded:
			return t("sync.vaultsAreLeftOut");
		default:
			return t("sync.aMatcherRule", {
				matcher: matcherLabels[matchedBy]
					? t(matcherLabels[matchedBy]).toLowerCase()
					: matchedBy,
			});
	}
}

export const ruleActionLabels: Record<SyncRuleAction, SimpleMessageKey> = {
	[SyncRuleAction.Include]: "sync.include",
	[SyncRuleAction.Exclude]: "sync.exclude",
	[SyncRuleAction.Readonly]: "sync.readOnly",
};

export const ruleActionOrder = [
	SyncRuleAction.Include,
	SyncRuleAction.Exclude,
	SyncRuleAction.Readonly,
] as const;

export const matcherLabels: Record<SyncRuleMatcherType, SimpleMessageKey> = {
	[SyncRuleMatcherType.FolderPath]: "common.folderPath",
	[SyncRuleMatcherType.FolderId]: "sync.folderId",
	[SyncRuleMatcherType.Tag]: "sync.tag",
	[SyncRuleMatcherType.LibraryKind]: "sync.libraryKind",
};

export const matcherOrder = [
	SyncRuleMatcherType.FolderPath,
	SyncRuleMatcherType.FolderId,
	SyncRuleMatcherType.Tag,
	SyncRuleMatcherType.LibraryKind,
] as const;

/** Reads as one phrase, e.g. "chrome on macos, desktop". */
export function describeTarget(
	target: SyncProfileTargetView,
	t: Translate,
): string {
	const place =
		target.browserFamily && target.platform
			? t("common.browserOnPlatform", {
					browser: target.browserFamily,
					platform: target.platform,
				})
			: target.browserFamily || target.platform;
	return (
		[
			place,
			target.spokeType,
			target.spokeId && t("sync.spokeId", { id: target.spokeId }),
			target.peerId && t("sync.peerId", { id: target.peerId }),
		]
			.filter(Boolean)
			.join(t("common.listSeparator")) || t("sync.anySpokeAndPeer")
	);
}

export const conflictResolutionLabels: Record<
	AppCoreConflictResolution,
	SimpleMessageKey
> = {
	[AppCoreConflictResolution.KeepServer]: "sync.keepServer",
	[AppCoreConflictResolution.KeepLocal]: "sync.keepLocal",
	[AppCoreConflictResolution.DuplicateBoth]: "sync.duplicateBoth",
	[AppCoreConflictResolution.SkipOrExclude]: "sync.skipOrExclude",
	[AppCoreConflictResolution.MarkResolved]: "sync.markResolved",
};

/** Choosing a version comes first; stepping around the conflict is quieter. */
export const conflictResolutionGroups: readonly {
	quiet: boolean;
	resolutions: readonly AppCoreConflictResolution[];
}[] = [
	{
		quiet: false,
		resolutions: [
			AppCoreConflictResolution.KeepServer,
			AppCoreConflictResolution.KeepLocal,
			AppCoreConflictResolution.DuplicateBoth,
		],
	},
	{
		quiet: true,
		resolutions: [
			AppCoreConflictResolution.SkipOrExclude,
			AppCoreConflictResolution.MarkResolved,
		],
	},
];

/** What carrying a resolution out does; `null` when there is nothing to do. */
export const conflictActionDescriptions: Record<
	AppCoreConflictResolution,
	SimpleMessageKey | null
> = {
	[AppCoreConflictResolution.KeepServer]: "sync.resetsBrowsersSyncPositionOn",
	[AppCoreConflictResolution.KeepLocal]: "sync.clearsBrowsersStaleLinkItem",
	[AppCoreConflictResolution.DuplicateBoth]:
		"sync.makesSureAmagiConflictsFolder",
	[AppCoreConflictResolution.SkipOrExclude]: "sync.addsRuleSyncProfileExcludes",
	[AppCoreConflictResolution.MarkResolved]: null,
};

const skippedActionReasons: Record<string, SimpleMessageKey> = {
	no_cursor_to_realign: "sync.browserHadNoSyncPosition",
	no_excludable_folder: "sync.thereNoFolderExclude",
	no_mapping_target: "sync.thereNoLinkClear",
};

/** The server adds actions independently, so unknown ones stay readable. */
export function describeExecutedAction(
	action: Record<string, unknown>,
	t: Translate,
): string {
	const kind = typeof action.kind === "string" ? action.kind : "";
	switch (kind) {
		case "realign_cursor":
			return t("sync.syncPositionReset", {
				from: String(action.previousClock),
				to: String(action.targetClock),
			});
		case "quarantine_folder_ready":
			return action.copiedNodeId
				? t("sync.copiedAmagiConflictsFolder")
				: t("sync.amagiConflictsFolderReadyNothing");
		case "exclude_rule_added":
			return t("sync.excludeRuleAddedSyncProfile");
		case "cleared_mapping":
			return t("sync.countStaleLinkCleared", {
				count: action.clearedCount === 1 ? 1 : String(action.clearedCount),
			});
		case "noop_recorded": {
			const reason = typeof action.reason === "string" ? action.reason : "";
			const known = skippedActionReasons[reason];
			return t("sync.nothingChangedReason", {
				reason: known
					? t(known)
					: reason.replaceAll("_", " ") || t("sync.noActionApplied"),
			});
		}
		default: {
			const words = kind.replaceAll("_", " ").trim();
			return words
				? words.charAt(0).toUpperCase() + words.slice(1)
				: t("common.finish");
		}
	}
}

const conflictTypeLabels: Record<string, SimpleMessageKey> = {
	mapping_missing: "sync.bookmarkNotLinkedLibrary",
	projection_violation: "sync.notAllowedSyncProfile",
	stale_base_clock: "sync.browserIsBehindTheLibrary",
	unsupported_vault_sync: "sync.vaultLibrariesDoNotSync",
};

const projectionReasonSummaries: Record<string, SimpleMessageKey> = {
	direction_pull_only: "sync.conflictSummaryDirectionPullOnly",
	node_excluded: "sync.conflictSummaryNodeExcluded",
	node_readonly: "sync.conflictSummaryNodeReadonly",
	parent_excluded: "sync.conflictSummaryParentExcluded",
	parent_readonly: "sync.conflictSummaryParentReadonly",
};

/** The server adds conflict types independently, so unknown ones stay readable. */
export function conflictTypeLabel(conflictType: string, t: Translate): string {
	const words = conflictType.replaceAll("_", " ").trim();
	const label = conflictTypeLabels[conflictType];
	if (label) {
		return t(label);
	}
	return words
		? words.charAt(0).toUpperCase() + words.slice(1)
		: t("sync.conflict");
}

/** Localizes known server conflict summaries while keeping unknown server messages readable. */
export function conflictSummaryLabel(
	conflict: {
		conflictType: string;
		summary: string;
		details?: Record<string, unknown>;
	},
	t: Translate,
): string {
	switch (conflict.conflictType) {
		case "stale_base_clock":
			return t("sync.conflictSummaryStaleBaseClock");
		case "mapping_missing":
			return t("sync.conflictSummaryMappingMissing");
		case "unsupported_vault_sync":
			return t("sync.conflictSummaryVaultUnsupported");
		case "projection_violation": {
			const reason =
				typeof conflict.details?.reason === "string"
					? conflict.details.reason
					: "";
			const key = projectionReasonSummaries[reason];
			return t(key ?? "sync.conflictSummaryProjectionViolation");
		}
		default:
			return conflict.summary;
	}
}
