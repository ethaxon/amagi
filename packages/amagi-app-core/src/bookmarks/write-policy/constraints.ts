import type { SyncSelection } from "../../sync/preset";
import { LocalNodeType } from "../../sync/protocol";

export interface BookmarkWriteConstraints {
	fixedNodeIds: string[];
	lockedParentIds: string[];
}

export interface BookmarkNodeProtection {
	id: string;
	parentId: string;
	folder: boolean;
	fixed?: boolean;
	managed?: boolean;
}

// A fixed folder can still accept children. Only managed protection propagates.
export function assessBookmarkStructure(options: {
	anchorId: string;
	managed?: boolean;
	lockRoot: boolean;
	nodes: Iterable<BookmarkNodeProtection>;
}): BookmarkWriteConstraints | undefined {
	const fixedNodeIds: string[] = [];
	const lockedParentIds: string[] = [];
	const managed = new Set<string>();
	if (options.managed) managed.add(options.anchorId);
	if (options.lockRoot || options.managed)
		lockedParentIds.push(options.anchorId);
	// Both native and document observations are parent-first.
	for (const node of options.nodes) {
		const readOnly = node.managed || managed.has(node.parentId);
		if (readOnly || node.fixed) fixedNodeIds.push(node.id);
		if (readOnly && node.folder) {
			managed.add(node.id);
			lockedParentIds.push(node.id);
		}
	}
	return fixedNodeIds.length || lockedParentIds.length
		? { fixedNodeIds, lockedParentIds }
		: undefined;
}

export function constrainBookmarkWrites({
	selection,
	constraints,
	skipSeparators = false,
}: {
	selection?: SyncSelection;
	constraints?: BookmarkWriteConstraints;
	skipSeparators?: boolean;
}) {
	if (!skipSeparators && !constraints) return selection;
	return {
		excludePaths: [],
		excludeTitles: [],
		replaceDestination: false,
		...selection,
		...constraints,
		...(skipSeparators
			? {
					excludeNodeTypes: [
						...new Set([
							...(selection?.excludeNodeTypes ?? []),
							LocalNodeType.Separator,
						]),
					],
				}
			: {}),
	};
}
