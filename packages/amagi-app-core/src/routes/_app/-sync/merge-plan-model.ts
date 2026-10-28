import {
	type LocalMergePlan,
	type LocalMergePlanItem,
	MergeBulkActionKind,
	MergeConflictKind,
	MergeItemDecision,
	type MergeItemStateView,
	MergeItemTier,
	MergePlanStatus,
	WrapperRootResolution,
} from "../../../sync";

export interface MergePlanRow {
	item: LocalMergePlanItem;
	/** Below its nearest ancestor of the same tier. */
	depth: number;
	/** Titles of the folders that will hold it, outermost first. */
	path: string[];
	/** Only there because a row below it matches the search. */
	isContext: boolean;
	/** Precomputed lowercased searchable text for this row. */
	searchText?: string;
}

/** One tier's items as a tree; what its folders in other tiers hold moves up. */
export function mergePlanRows(
	items: readonly LocalMergePlanItem[],
	tier: MergeItemTier,
): MergePlanRow[] {
	const byId = new Map(items.map((item) => [item.itemId, item]));
	const ancestorsOf = (item: LocalMergePlanItem): LocalMergePlanItem[] => {
		const ancestors: LocalMergePlanItem[] = [];
		// An unresolved move cycle has no outermost folder.
		const seen = new Set([item.itemId]);
		let parent = byId.get(item.mergedParentItemId ?? "");
		while (parent && !seen.has(parent.itemId)) {
			seen.add(parent.itemId);
			ancestors.unshift(parent);
			parent = byId.get(parent.mergedParentItemId ?? "");
		}
		return ancestors;
	};
	const entries = items
		.filter((item) => item.tier === tier)
		.map((item) => ({ item, ancestors: ancestorsOf(item) }));
	const children = new Map<string | null, typeof entries>();
	for (const entry of entries) {
		const parentId =
			entry.ancestors.findLast((ancestor) => ancestor.tier === tier)?.itemId ??
			null;
		const siblings = children.get(parentId);
		if (siblings) {
			siblings.push(entry);
		} else {
			children.set(parentId, [entry]);
		}
	}

	const rows: MergePlanRow[] = [];
	const placed = new Set<string>();
	const visit = (entry: (typeof entries)[number], depth: number): void => {
		if (placed.has(entry.item.itemId)) {
			return;
		}
		placed.add(entry.item.itemId);
		const path = entry.ancestors.map((ancestor) => ancestor.mergedTitle);
		rows.push({
			item: entry.item,
			depth,
			path,
			isContext: false,
			searchText: buildRowSearchText(entry.item, path),
		});
		for (const child of children.get(entry.item.itemId) ?? []) {
			visit(child, depth + 1);
		}
	};
	for (const entry of children.get(null) ?? []) {
		visit(entry, 0);
	}
	// Members of a cycle are each other's ancestors, so nothing above reached them.
	for (const entry of entries) {
		visit(entry, 0);
	}
	return rows;
}

export const MergeTierFilter = { All: "all", ...MergeItemTier } as const;

export type MergeTierFilter =
	(typeof MergeTierFilter)[keyof typeof MergeTierFilter];

/** Rows with every searched word in their titles, addresses or folders. */
export function searchMergePlanRows(
	rows: readonly MergePlanRow[],
	query: string,
): MergePlanRow[] {
	const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
	if (words.length === 0) {
		return [...rows];
	}
	const found: MergePlanRow[] = [];
	let contextDepth = 0;
	// From the end, so that what a folder holds is known before the folder.
	for (let index = rows.length - 1; index >= 0; index -= 1) {
		const row = rows[index];
		const text = row.searchText ?? buildRowSearchText(row.item, row.path);
		const matches = words.every((word) => text.includes(word));
		if (matches || row.depth < contextDepth) {
			found.push({ ...row, isContext: !matches });
			contextDepth = row.depth;
		}
	}
	return found.reverse();
}

function buildRowSearchText(
	item: LocalMergePlanItem,
	path: readonly string[],
): string {
	const parts: Array<string | null | undefined> = [
		item.mergedTitle,
		item.mergedUrl,
		item.projectedLocalUrl,
		...path,
	];
	for (const state of [item.baseState, item.localState, item.remoteState]) {
		if (state) {
			parts.push(state.title, state.url, state.parentPath);
		}
	}
	return parts.join("\n").toLowerCase();
}

/** The undecided conflict after (or before) the current one, around the ends. */
export function adjacentConflict(options: {
	rows: readonly MergePlanRow[];
	currentId: string | null;
	step: 1 | -1;
}): MergePlanRow | null {
	const { rows, step } = options;
	const current = rows.findIndex(
		(row) => row.item.itemId === options.currentId,
	);
	const start = current < 0 && step < 0 ? rows.length : current;
	for (let offset = 1; offset <= rows.length; offset += 1) {
		const index = (start + step * offset + rows.length * 2) % rows.length;
		const row = rows[index];
		if (row && row.item.resolution === null) {
			return row;
		}
	}
	return null;
}

/** How many items a bulk action would decide. Decided ones are left alone. */
export function bulkActionCount(
	items: readonly LocalMergePlanItem[],
	kind: MergeBulkActionKind,
): number {
	const decision = bulkDecisions[kind];
	const tier =
		kind === MergeBulkActionKind.AcceptAllSuggested
			? MergeItemTier.Suggested
			: MergeItemTier.HardConflict;
	const titlesOnly =
		kind === MergeBulkActionKind.ResolveTitleConflictsKeepLocal ||
		kind === MergeBulkActionKind.ResolveTitleConflictsKeepRemote;
	return items.filter(
		(item) =>
			item.tier === tier &&
			item.resolution === null &&
			item.allowedResolutions.includes(decision) &&
			(!titlesOnly || differsInTitleOnly(item)),
	).length;
}

const bulkDecisions: Record<MergeBulkActionKind, MergeItemDecision> = {
	[MergeBulkActionKind.AcceptAllSuggested]: MergeItemDecision.AcceptMatch,
	[MergeBulkActionKind.ResolveConflictsKeepLocal]: MergeItemDecision.KeepLocal,
	[MergeBulkActionKind.ResolveConflictsKeepRemote]:
		MergeItemDecision.KeepRemote,
	[MergeBulkActionKind.ResolveConflictsKeepBoth]: MergeItemDecision.KeepBoth,
	[MergeBulkActionKind.ResolveTitleConflictsKeepRemote]:
		MergeItemDecision.KeepRemote,
	[MergeBulkActionKind.ResolveTitleConflictsKeepLocal]:
		MergeItemDecision.KeepLocal,
};

function differsInTitleOnly(item: LocalMergePlanItem): boolean {
	return (
		item.conflictKind === MergeConflictKind.ConcurrentUpdate &&
		item.localState !== null &&
		item.remoteState !== null &&
		item.localState.url === item.remoteState.url
	);
}

export const MergeSide = { Local: "local", Remote: "remote" } as const;

export type MergeSide = (typeof MergeSide)[keyof typeof MergeSide];

/**
 * Whether a side's value is one to look at: not what both sides last agreed on,
 * or, where they never did, not what the other side has.
 */
export function isChangedField(
	item: LocalMergePlanItem,
	side: MergeSide,
	field: keyof MergeItemStateView,
): boolean {
	const own = side === MergeSide.Local ? item.localState : item.remoteState;
	const other = side === MergeSide.Local ? item.remoteState : item.localState;
	const compared = item.baseState ?? other;
	return own !== null && compared !== null && own[field] !== compared[field];
}

export function unresolvedConflictCount(plan: LocalMergePlan): number {
	return Math.max(
		0,
		plan.summary.hardConflictCount - plan.summary.resolvedConflictCount,
	);
}

export const ApplyBlocker = {
	Conflicts: "conflicts",
	Wrapper: "wrapper",
	Draft: "draft",
	Expired: "expired",
	Finished: "finished",
} as const;

export type ApplyBlocker = (typeof ApplyBlocker)[keyof typeof ApplyBlocker];

/** Why the plan cannot be applied; `null` when it can. */
export function applyBlocker(plan: LocalMergePlan): ApplyBlocker | null {
	if (unresolvedConflictCount(plan) > 0) {
		return ApplyBlocker.Conflicts;
	}
	switch (plan.status) {
		case MergePlanStatus.Ready:
		// The cloud half is done; applying again finishes the browser's.
		case MergePlanStatus.Applied:
			return null;
		case MergePlanStatus.Draft:
			return plan.wrapperRootSuggestion?.resolution ===
				WrapperRootResolution.Pending
				? ApplyBlocker.Wrapper
				: ApplyBlocker.Draft;
		case MergePlanStatus.Expired:
			return ApplyBlocker.Expired;
		case MergePlanStatus.Acked:
			return ApplyBlocker.Finished;
	}
}
