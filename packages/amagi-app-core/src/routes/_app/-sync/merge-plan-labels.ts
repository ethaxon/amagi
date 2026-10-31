import type { SimpleMessageKey, Translate } from "../../../i18n";
import {
	BookmarkAnchorKind,
	MergeBulkActionKind,
	MergeConflictKind,
	MergeItemAction,
	MergeItemDecision,
	SyncErrorCode,
	WrapperRootDecision,
} from "../../../sync";
import { ApplyBlocker, MergeTierFilter } from "./merge-plan-model";

export const anchorKindLabels: Record<BookmarkAnchorKind, SimpleMessageKey> = {
	[BookmarkAnchorKind.Root]: "sync.everythingInThisBrowser",
	[BookmarkAnchorKind.Toolbar]: "sync.bookmarksBar",
	[BookmarkAnchorKind.Other]: "sync.otherBookmarks",
	[BookmarkAnchorKind.Mobile]: "sync.mobileBookmarks",
	[BookmarkAnchorKind.Folder]: "common.folder",
};

export const mergeActionLabels: Record<MergeItemAction, SimpleMessageKey> = {
	[MergeItemAction.Unchanged]: "syncPlan.actionUnchanged",
	[MergeItemAction.MatchOnly]: "syncPlan.actionMatchOnly",
	[MergeItemAction.PushCreate]: "syncPlan.actionPushCreate",
	[MergeItemAction.PushUpdate]: "syncPlan.actionPushUpdate",
	[MergeItemAction.PushMove]: "syncPlan.actionPushMove",
	[MergeItemAction.PushDelete]: "syncPlan.actionPushDelete",
	[MergeItemAction.PullCreate]: "syncPlan.actionPullCreate",
	[MergeItemAction.PullUpdate]: "syncPlan.actionPullUpdate",
	[MergeItemAction.PullMove]: "syncPlan.actionPullMove",
	[MergeItemAction.PullDelete]: "syncPlan.actionPullDelete",
	[MergeItemAction.Conflict]: "syncPlan.actionConflict",
	[MergeItemAction.SplitKeepBoth]: "syncPlan.actionSplitKeepBoth",
};

export const mergeConflictLabels: Record<MergeConflictKind, SimpleMessageKey> =
	{
		[MergeConflictKind.ConcurrentUpdate]: "syncPlan.conflictConcurrentUpdate",
		[MergeConflictKind.MoveMoveConflict]: "syncPlan.conflictMoveMove",
		[MergeConflictKind.ObservedAbsence]: "syncPlan.conflictObservedAbsence",
		[MergeConflictKind.DeleteVsUpdate]: "syncPlan.conflictDeleteVsUpdate",
		[MergeConflictKind.DeleteVsMove]: "syncPlan.conflictDeleteVsMove",
		[MergeConflictKind.DeleteParentVsAddChild]:
			"syncPlan.conflictDeleteParentVsAddChild",
		[MergeConflictKind.PeerWriteRestricted]: "syncPlan.peerWriteRestricted",
		[MergeConflictKind.MoveCycle]: "syncPlan.conflictMoveCycle",
		[MergeConflictKind.ProjectionViolation]:
			"syncPlan.conflictProjectionViolation",
	};

export const mergeDecisionLabels = {
	[MergeItemDecision.AcceptMatch]: "syncPlan.accept",
	[MergeItemDecision.SplitMatch]: "syncPlan.undoMatch",
	[MergeItemDecision.KeepLocal]: "syncPlan.keepPeer",
	[MergeItemDecision.KeepRemote]: "syncPlan.keepCloud",
	[MergeItemDecision.KeepBoth]: "syncPlan.keepBoth",
	[MergeItemDecision.CustomEdit]: "syncPlan.customEdit",
} as const satisfies Record<MergeItemDecision, SimpleMessageKey>;

/** The decisions that need nothing else from the reader. */
export const plainDecisionOrder = [
	MergeItemDecision.AcceptMatch,
	MergeItemDecision.SplitMatch,
	MergeItemDecision.KeepLocal,
	MergeItemDecision.KeepRemote,
	MergeItemDecision.KeepBoth,
] as const;

export const bulkActionGroups: ReadonlyArray<{
	title: SimpleMessageKey;
	actions: ReadonlyArray<{
		kind: MergeBulkActionKind;
		label: SimpleMessageKey;
	}>;
}> = [
	{
		title: "syncPlan.suggestedMatches",
		actions: [
			{
				kind: MergeBulkActionKind.AcceptAllSuggested,
				label: "syncPlan.bulkAcceptSuggested",
			},
		],
	},
	{
		title: "syncPlan.bulkConflicts",
		actions: [
			{
				kind: MergeBulkActionKind.ResolveConflictsKeepLocal,
				label: "syncPlan.bulkKeepPeer",
			},
			{
				kind: MergeBulkActionKind.ResolveConflictsKeepRemote,
				label: "syncPlan.bulkKeepCloud",
			},
			{
				kind: MergeBulkActionKind.ResolveConflictsKeepBoth,
				label: "syncPlan.bulkKeepBoth",
			},
		],
	},
	{
		title: "syncPlan.bulkTitleConflicts",
		actions: [
			{
				kind: MergeBulkActionKind.ResolveTitleConflictsKeepRemote,
				label: "syncPlan.bulkCloudTitles",
			},
			{
				kind: MergeBulkActionKind.ResolveTitleConflictsKeepLocal,
				label: "syncPlan.bulkPeerTitles",
			},
		],
	},
];

export const tierFilterLabels: Record<MergeTierFilter, SimpleMessageKey> = {
	[MergeTierFilter.All]: "syncPlan.filterAll",
	[MergeTierFilter.HardConflict]: "syncPlan.filterConflicts",
	[MergeTierFilter.Suggested]: "syncPlan.filterSuggested",
	[MergeTierFilter.AutoResolved]: "syncPlan.filterAutoMerged",
};

export const tierFilterOrder = [
	MergeTierFilter.All,
	MergeTierFilter.HardConflict,
	MergeTierFilter.Suggested,
	MergeTierFilter.AutoResolved,
] as const;

export const wrapperDecisions: ReadonlyArray<{
	value: WrapperRootDecision;
	label: SimpleMessageKey;
	hint: SimpleMessageKey;
}> = [
	{
		value: WrapperRootDecision.ReanchorToInnerRoot,
		label: "syncPlan.wrapperReanchor",
		hint: "syncPlan.wrapperReanchorHint",
	},
	{
		value: WrapperRootDecision.SyncWrapperToCloud,
		label: "syncPlan.wrapperSyncToCloud",
		hint: "syncPlan.wrapperSyncToCloudHint",
	},
	{
		value: WrapperRootDecision.FlattenWrapperLocally,
		label: "syncPlan.wrapperFlatten",
		hint: "syncPlan.wrapperFlattenHint",
	},
];

export const applyBlockerLabels: Record<
	Exclude<ApplyBlocker, typeof ApplyBlocker.Conflicts>,
	SimpleMessageKey
> = {
	[ApplyBlocker.Wrapper]: "syncPlan.blockedByWrapper",
	[ApplyBlocker.Draft]: "syncPlan.blockedByDraft",
	[ApplyBlocker.Expired]: "syncPlan.blockedByExpiry",
	[ApplyBlocker.Finished]: "syncPlan.blockedByFinished",
};

export function percent(ratio: number): string {
	return `${Math.round(ratio * 100)}%`;
}

const matchReasonLabels: Record<string, SimpleMessageKey> = {
	directory_majority_vote: "syncPlan.reasonDirectoryVote",
	duplicate_url_disambiguated: "syncPlan.reasonDuplicateUrl",
	exact_subtree_hash: "syncPlan.reasonExactSubtree",
	exact_subtree_structure_renamed: "syncPlan.reasonRenamedSubtree",
	existing_mapping: "syncPlan.reasonExistingMapping",
	fuzzy_folder_similarity: "syncPlan.reasonFuzzyFolder",
	fuzzy_url_title_similarity: "syncPlan.reasonFuzzy",
	unique_normalized_url: "syncPlan.reasonUniqueUrl",
};

const evidenceLabels: Record<string, SimpleMessageKey> = {
	containment: "syncPlan.evidenceContainment",
	moved_folder: "syncPlan.evidenceMovedFolder",
	same_host: "syncPlan.evidenceSameHost",
	same_normalized_url: "syncPlan.evidenceSameUrl",
	title_and_path_similarity: "syncPlan.evidenceTitleAndPath",
	title_similarity: "syncPlan.evidenceTitleSimilarity",
	weighted_jaccard: "syncPlan.evidenceOverlap",
};

/** The server adds match reasons independently, so unknown ones stay readable. */
export function matchReasonLabel(reason: string, t: Translate): string {
	const known = matchReasonLabels[reason];
	return known ? t(known) : humanize(reason);
}

/** `kind` or `kind:value`; the server adds kinds independently. */
export function evidenceLabel(evidence: string, t: Translate): string {
	const separator = evidence.indexOf(":");
	const kind = separator < 0 ? evidence : evidence.slice(0, separator);
	const rawValue = separator < 0 ? "" : evidence.slice(separator + 1).trim();
	const known = evidenceLabels[kind];
	const label = known ? t(known) : humanize(kind);
	if (!rawValue) {
		return label;
	}
	const ratio = Number(rawValue);
	const isRatio = rawValue.includes(".") && ratio >= 0 && ratio <= 1;
	return t("syncPlan.evidenceWithValue", {
		label,
		value: isRatio ? percent(ratio) : rawValue,
	});
}

const errorLabels: Record<string, SimpleMessageKey> = {
	binding_not_found: "syncPlan.errorBindingNotFound",
	[SyncErrorCode.InvalidLocalPlan]: "syncPlan.errorInvalidLocalPlan",
	[SyncErrorCode.LocalAnchorNotFound]: "syncPlan.errorAnchorNotFound",
	[SyncErrorCode.LocalTreeChanged]: "syncPlan.errorTreeChanged",
	plan_expired: "syncPlan.blockedByExpiry",
	plan_has_unresolved_conflicts: "syncPlan.errorUnresolvedConflicts",
	plan_not_found: "syncPlan.errorPlanNotFound",
	plan_stale: "syncPlan.errorPlanStale",
	[SyncErrorCode.NoIncludedLibrary]: "sync.statusNoIncludedLibrary",
	unauthenticated: "sync.statusSignInRequired",
	unsupported_vault_sync: "sync.vaultLibrariesDoNotSync",
};

export function syncErrorLabel(error: unknown, t: Translate): string {
	const message = error instanceof Error ? error.message : String(error);
	const code =
		typeof error === "object" && error !== null && "code" in error
			? error.code
			: undefined;
	if (code === SyncErrorCode.LocalApplyIncomplete) {
		return t("syncPlan.errorApplyIncomplete", { reason: message });
	}
	return typeof code === "string" && Object.hasOwn(errorLabels, code)
		? t(errorLabels[code])
		: message;
}

function humanize(value: string): string {
	const words = value.replaceAll("_", " ").trim();
	return words.charAt(0).toUpperCase() + words.slice(1);
}
