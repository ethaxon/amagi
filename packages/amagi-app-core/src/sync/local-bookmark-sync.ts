import type { CryptoService } from "../crypto";
import type { LocalBookmarkAdapter, LocalBookmarkAnchor } from "./adapter";
import type { SyncBindingInput } from "./binding";
import type { RebuildMappingsResult } from "./mapping-rebuild";
import type { ApplyAndAckSyncPlanResult } from "./plan-execution";
import type { SyncBindingRef, SyncDirection, SyncSelection } from "./preset";
import type {
	AmagiSyncApi,
	DeleteSyncBindingResponse,
	SyncMergePlanResponse,
	SyncPeerBindingView,
	SyncResolvePlanRequest,
} from "./protocol";
import type { OpenSyncSessionOptions } from "./session";

export interface LocalSyncDependencies extends OpenSyncSessionOptions {
	crypto: Pick<CryptoService, "sha256">;
	api: Omit<AmagiSyncApi, "rebuildMappings">;
	adapter: Pick<
		LocalBookmarkAdapter,
		"getCapabilities" | "loadSubtree" | "applyLocalPlan"
	>;
}

/** How the last sync in this browser ended. */
export interface LocalSyncStatusView {
	code?: string;
	status: import("./storage").LocalSyncStatus;
	message: string;
}

/** Every method rejects with a message to show. */
export interface LocalBookmarkSyncClient {
	bindLocalPeer?(peerId: string): Promise<string>;
	readStatus?(): Promise<LocalSyncStatusView>;
	/** The browser folders that can be linked, parents first. */
	listLocalAnchors(): Promise<LocalBookmarkAnchor[]>;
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
	}): Promise<SyncMergePlanResponse>;
	resolve(options: {
		planId: string;
		request: SyncResolvePlanRequest;
	}): Promise<SyncMergePlanResponse>;
	/** Safe to repeat: it finishes what an earlier attempt left undone. */
	applyAndAck(options: {
		planId: string;
		binding: SyncBindingRef;
	}): Promise<ApplyAndAckSyncPlanResult>;
	rebuildPeerMappings?(options?: {
		dryRun?: boolean;
	}): Promise<RebuildMappingsResult>;
}
