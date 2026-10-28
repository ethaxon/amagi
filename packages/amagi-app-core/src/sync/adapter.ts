import type { SyncBindingRef, SyncSelection } from "./preset";
import type {
	LocalApplyOp,
	LocalCreatedMapping,
	LocalNodeSnapshot,
} from "./protocol";

export const LocalBookmarkAnchorKind = {
	Toolbar: "toolbar",
	Other: "other",
	Mobile: "mobile",
	Root: "root",
	Folder: "folder",
} as const;

export type LocalBookmarkAnchorKind =
	(typeof LocalBookmarkAnchorKind)[keyof typeof LocalBookmarkAnchorKind];

export interface LocalBookmarkAnchor {
	id: string;
	parentId: string | null;
	/** Native title, including the empty string. Display fallbacks belong to the view. */
	title: string;
	rootKind: LocalBookmarkAnchorKind;
	preferred?: boolean;
	canReadChildren: boolean;
	canWriteChildren: boolean;
}

export type LocalBookmarkScope = Pick<
	SyncBindingRef,
	"id" | "localAnchorExternalId" | "remoteSubtreeRootId"
>;

export interface LocalApplyOptions {
	ops: readonly LocalApplyOp[];
	binding: LocalBookmarkScope;
	/** Links that exist before the plan runs, so parents can be named by server id. */
	knownMappings?: readonly LocalCreatedMapping[];
	/** What an interrupted run of the same plan already created. */
	completedMappings?: readonly LocalCreatedMapping[];
}

export interface LocalApplyResult {
	localCreatedMappings: LocalCreatedMapping[];
}

export interface LocalBookmarkSnapshot {
	rootId: string;
	nodes: LocalNodeSnapshot[];
}

export interface LocalBookmarkAdapter {
	/** Restrict the requested selection to the tree the adapter can represent. */
	scopeSelection(selection?: SyncSelection): SyncSelection | undefined;
	/** The whole peer tree, which a mapping rebuild matches again. */
	loadBookmarkTree(options: {
		bindings: readonly LocalBookmarkScope[];
	}): Promise<LocalBookmarkSnapshot>;
	/** Everything below the folder, parents first; the folder itself is left out. */
	loadSubtree(binding: LocalBookmarkScope): Promise<LocalNodeSnapshot[]>;
	/** Rejects with `LocalApplyError` once anything has been written. */
	applyLocalPlan(options: LocalApplyOptions): Promise<LocalApplyResult>;
}
