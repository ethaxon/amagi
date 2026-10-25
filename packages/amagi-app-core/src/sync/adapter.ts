import type {
	LocalApplyOp,
	LocalBookmarkAnchorKind,
	LocalCreatedMapping,
	LocalNodeSnapshot,
} from "./protocol";

export interface LocalBookmarkAnchor {
	id: string;
	parentId: string | null;
	/** Browser title, including the empty string. Display fallbacks belong to the view. */
	title: string;
	rootKind: LocalBookmarkAnchorKind;
	canReadChildren: boolean;
	canWriteChildren: boolean;
}

export interface LocalApplyOptions {
	ops: readonly LocalApplyOp[];
	/** Receives what has no parent of its own in the plan. */
	localAnchorExternalId: string;
	/** Links that exist before the plan runs, so parents can be named by server id. */
	knownMappings?: readonly LocalCreatedMapping[];
	/** What an interrupted run of the same plan already created. */
	completedMappings?: readonly LocalCreatedMapping[];
}

export interface LocalApplyResult {
	localCreatedMappings: LocalCreatedMapping[];
}

export interface LocalBookmarkCapabilities {
	canCreateSeparators?: boolean;
	canReadBookmarks: boolean;
	canWriteBookmarks: boolean;
}

export interface LocalBookmarkSnapshot {
	rootId: string;
	nodes: LocalNodeSnapshot[];
}

export interface LocalBookmarkAdapter {
	getCapabilities():
		| Promise<LocalBookmarkCapabilities>
		| LocalBookmarkCapabilities;
	/** The whole browser tree, which a mapping rebuild matches again. */
	loadBookmarkTree(): Promise<LocalBookmarkSnapshot>;
	/** Everything below the folder, parents first; the folder itself is left out. */
	loadSubtree(options: {
		localAnchorExternalId: string;
	}): Promise<LocalNodeSnapshot[]>;
	/** Rejects with `LocalApplyError` once anything has been written. */
	applyLocalPlan(options: LocalApplyOptions): Promise<LocalApplyResult>;
}
