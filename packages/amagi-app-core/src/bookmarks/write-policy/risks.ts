import {
	type LocalNodeSnapshot,
	LocalNodeType,
	MergeItemAction,
	type SyncMergePlanResponse,
} from "../../sync/protocol";
import { BookmarkRepresentation } from "../representation";
import { supportsFileSeparators } from "./index";

export interface BookmarkWriteRisks {
	duplicateTitle: string | null;
	movesToFavorites: boolean;
	dropsSeparators: boolean;
}

type Entry = Pick<LocalNodeSnapshot, "nodeType" | "title"> & {
	parentClientExternalId: string | null;
};

/** Check the file's siblings by identity. Folder paths need not be unique. */
export function bookmarkWriteRisks({
	target,
	nodes,
}: {
	target: BookmarkRepresentation;
	nodes: Iterable<Entry>;
}): BookmarkWriteRisks | null {
	const safari = target === BookmarkRepresentation.Safari;
	const separators = supportsFileSeparators(target);
	if (!safari && separators) return null;
	const seen = new Set<string>();
	let duplicateTitle: string | null = null;
	let movesToFavorites = false;
	let dropsSeparators = false;
	for (const { parentClientExternalId, nodeType, title } of nodes) {
		if (nodeType === LocalNodeType.Separator) {
			if (!separators) dropsSeparators = true;
			continue;
		}
		if (!safari) continue;
		if (nodeType === LocalNodeType.Folder && title === "Bookmarks Bar")
			movesToFavorites = true;
		if (duplicateTitle !== null) continue;
		const key = JSON.stringify([parentClientExternalId, nodeType, title]);
		if (seen.has(key)) duplicateTitle = title;
		else seen.add(key);
	}
	return duplicateTitle !== null || movesToFavorites || dropsSeparators
		? { duplicateTitle, movesToFavorites, dropsSeparators }
		: null;
}

/** Preview items can include cloud-only entries. Check the committed output again before writing. */
export function previewBookmarkWriteRisks({
	target,
	plan,
}: {
	target: BookmarkRepresentation;
	plan: SyncMergePlanResponse;
}) {
	function* entries() {
		for (const item of plan.items) {
			if (
				item.action === MergeItemAction.PushDelete ||
				item.action === MergeItemAction.PullDelete ||
				item.action === MergeItemAction.Conflict
			)
				continue;
			if (
				!item.localState &&
				item.action !== MergeItemAction.PullCreate &&
				item.action !== MergeItemAction.SplitKeepBoth
			)
				continue;
			yield {
				parentClientExternalId: item.mergedParentItemId,
				nodeType: item.nodeType,
				title: item.mergedTitle,
			};
		}
	}
	return bookmarkWriteRisks({ target, nodes: entries() });
}
