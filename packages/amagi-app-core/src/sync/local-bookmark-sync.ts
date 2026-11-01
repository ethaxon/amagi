import type { CryptoService } from "../crypto";
import type { SyncBindingInput } from "./binding";
import type { BookmarkAnchor } from "./bookmark-anchor";
import type { BookmarkTreeAccess } from "./bookmark-tree-access";
import type { RebuildMappingsResult } from "./mapping-rebuild";
import type { ApplyAndAckSyncPlanResult } from "./plan-execution";
import type { SyncBindingRef, SyncDirection, SyncSelection } from "./preset";
import type {
	AmagiSyncApi,
	DeleteSyncBindingResponse,
	MergePlanItemView,
	SyncMergePlanResponse,
	SyncPeerBindingView,
	SyncResolvePlanRequest,
} from "./protocol";
import type { OpenSyncSessionOptions } from "./session";

export interface LocalSyncDependencies extends OpenSyncSessionOptions {
	crypto: Pick<CryptoService, "sha256">;
	api: Omit<AmagiSyncApi, "rebuildMappings">;
	bookmarkTree: Pick<
		BookmarkTreeAccess,
		"constrainSelection" | "readSubtree" | "applyOperations"
	>;
}

/** How the last sync on this peer ended. */
export interface LocalSyncStatusView {
	code?: string;
	status: import("./storage").LocalSyncStatus;
	message: string;
}

/** Display hints supplied by the host never become part of the wire plan. */
export interface LocalMergePlanItem extends MergePlanItemView {
	projectedLocalUrl?: string;
}
export interface LocalMergePlan extends SyncMergePlanResponse {
	items: LocalMergePlanItem[];
}

/** Every method rejects with a message to show. */
export interface LocalBookmarkSyncClient {
	bindLocalPeer?(peerId: string): Promise<string>;
	readStatus?(): Promise<LocalSyncStatusView>;
	/** The local folders that can be linked, parents first. */
	listBookmarkAnchors(): Promise<BookmarkAnchor[]>;
	listBindings(options?: {
		libraryId?: string | null;
	}): Promise<SyncPeerBindingView[]>;
	upsertBinding(binding: SyncBindingInput): Promise<SyncPeerBindingView>;
	deleteBinding(options: {
		bindingId: string;
	}): Promise<DeleteSyncBindingResponse>;
	preview(options: {
		binding: SyncBindingRef;
		directionOverride?: SyncDirection | null;
		selection?: SyncSelection;
	}): Promise<LocalMergePlan>;
	reopenPreview?(options: {
		planId: string;
		binding: SyncBindingRef;
	}): Promise<LocalMergePlan | null>;
	resolve(options: {
		planId: string;
		request: SyncResolvePlanRequest;
	}): Promise<LocalMergePlan>;
	/** Safe to repeat: it finishes what an earlier attempt left undone. */
	applyAndAck(options: {
		planId: string;
		binding: SyncBindingRef;
	}): Promise<ApplyAndAckSyncPlanResult>;
	rebuildPeerMappings?(options?: {
		dryRun?: boolean;
	}): Promise<RebuildMappingsResult>;
}
