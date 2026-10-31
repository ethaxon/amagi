import type { BookmarkWriteConstraints } from "../bookmarks/write-policy/constraints";
import type { SyncBindingRef, SyncSelection } from "./preset";
import type {
	LocalApplyOp,
	LocalCreatedMapping,
	LocalNodeSnapshot,
} from "./protocol";

export type BookmarkTreeScope = Pick<
	SyncBindingRef,
	"id" | "localAnchorExternalId" | "remoteSubtreeRootId"
>;

export interface ApplyBookmarkOperationsOptions {
	ops: readonly LocalApplyOp[];
	binding: BookmarkTreeScope;
	/** Links that exist before the plan runs, so parents can be named by server id. */
	knownMappings?: readonly LocalCreatedMapping[];
	/** What an interrupted run of the same plan already created. */
	completedMappings?: readonly LocalCreatedMapping[];
}

export interface ApplyBookmarkOperationsResult {
	localCreatedMappings: LocalCreatedMapping[];
}

export interface BookmarkTreeSnapshot {
	rootId: string;
	nodes: LocalNodeSnapshot[];
}

export interface BookmarkSubtreeSnapshot {
	nodes: LocalNodeSnapshot[];
	writeConstraints?: BookmarkWriteConstraints;
}

export interface BookmarkTreeAccess {
	/** Restrict the requested selection to the representable tree. */
	constrainSelection(selection?: SyncSelection): SyncSelection | undefined;
	/** The whole peer tree, which a mapping rebuild matches again. */
	readTree(options: {
		bindings: readonly BookmarkTreeScope[];
	}): Promise<BookmarkTreeSnapshot>;
	/** Everything below the folder, parents first; the folder itself is left out. */
	readSubtree(binding: BookmarkTreeScope): Promise<BookmarkSubtreeSnapshot>;
	/** Rejects with `LocalApplyError` once anything has been written. */
	applyOperations(
		options: ApplyBookmarkOperationsOptions,
	): Promise<ApplyBookmarkOperationsResult>;
}
