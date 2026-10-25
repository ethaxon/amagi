import type { BookmarkMetadataPatch } from "../bookmarks/metadata";
import type { SpokeView } from "../spoke/views";
import type { SyncPeerProgress, SyncPeerView } from "../sync-peer";
import type { SyncDirection, SyncSelection } from "./preset";
import type { SyncProfileView } from "./profile";

export const LocalNodeType = {
	Folder: "folder",
	Bookmark: "bookmark",
	Separator: "separator",
} as const;

export type LocalNodeType = (typeof LocalNodeType)[keyof typeof LocalNodeType];

export const LocalBookmarkAnchorKind = {
	Toolbar: "toolbar",
	Other: "other",
	Mobile: "mobile",
	Root: "root",
	Folder: "folder",
} as const;

export type LocalBookmarkAnchorKind =
	(typeof LocalBookmarkAnchorKind)[keyof typeof LocalBookmarkAnchorKind];

export interface SpokeRegistrationRequest {
	installationId: string;
	spokeId: string | null;
}

export interface SyncPeerRegistrationRequest {
	existingPeerId?: string;
	hostProfileName: string | null;
	localStoreKey: string;
	capabilities: Record<string, unknown>;
}

export interface RegisterPeerRequest {
	spoke: SpokeRegistrationRequest;
	peer: SyncPeerRegistrationRequest;
}

export interface SyncLibraryView {
	id: string;
	name: string;
	kind: string;
	projection: string;
	currentRevisionClock: number;
}

export interface RegisterPeerResponse {
	spoke: SpokeView;
	peer: SyncPeerView;
	defaultProfile: SyncProfileView;
}

export interface SyncSessionStartRequest {
	peerId: string;
	preferredProfileId: string | null;
}

export interface SyncSessionStartResponse {
	peer: SyncPeerView;
	selectedProfile: SyncProfileView;
	libraries: SyncLibraryView[];
	serverTime: string;
}

export interface PeerNodeMappingView {
	peerId: string;
	serverNodeId: string;
	clientExternalId: string;
}

export interface MappingRebuildNode {
	clientExternalId: string;
	parentClientExternalId: string | null;
	nodeType: LocalNodeType;
	title: string;
	url: string | null;
	/** A folder's own path; for anything else, the path of the folder holding it. */
	folderPath: string | null;
}

export interface RebuildMappingsRequest {
	peerId: string;
	libraryId: string;
	profileId?: string;
	dryRun?: boolean;
	localNodes: MappingRebuildNode[];
}

export interface RebuildMappingsSummaryView {
	preservedMappings: number;
	createdMappings: number;
	prunedMappings: number;
	unmatchedServerNodes: number;
	unmatchedLocalNodes: number;
}

export interface RebuildMappingsResponse {
	peerId: string;
	libraryId: string;
	profileId: string;
	currentClock: number;
	dryRun: boolean;
	summary: RebuildMappingsSummaryView;
	mappings: PeerNodeMappingView[];
}

export const MergePlanStatus = {
	Draft: "draft",
	Ready: "ready",
	Applied: "applied",
	Acked: "acked",
	Expired: "expired",
} as const;

export type MergePlanStatus =
	(typeof MergePlanStatus)[keyof typeof MergePlanStatus];

export const MergeItemTier = {
	AutoResolved: "auto_resolved",
	Suggested: "suggested",
	HardConflict: "hard_conflict",
} as const;

export type MergeItemTier = (typeof MergeItemTier)[keyof typeof MergeItemTier];

export const MergeItemAction = {
	Unchanged: "unchanged",
	MatchOnly: "match_only",
	PushCreate: "push_create",
	PushUpdate: "push_update",
	PushMove: "push_move",
	PushDelete: "push_delete",
	PullCreate: "pull_create",
	PullUpdate: "pull_update",
	PullMove: "pull_move",
	PullDelete: "pull_delete",
	Conflict: "conflict",
	SplitKeepBoth: "split_keep_both",
} as const;

export type MergeItemAction =
	(typeof MergeItemAction)[keyof typeof MergeItemAction];

export const MergeConflictKind = {
	ConcurrentUpdate: "concurrent_update",
	MoveMoveConflict: "move_move_conflict",
	ObservedAbsence: "observed_absence",
	DeleteVsUpdate: "delete_vs_update",
	DeleteVsMove: "delete_vs_move",
	DeleteParentVsAddChild: "delete_parent_vs_add_child",
	MoveCycle: "move_cycle",
	ProjectionViolation: "projection_violation",
} as const;

export type MergeConflictKind =
	(typeof MergeConflictKind)[keyof typeof MergeConflictKind];

export const MergeItemDecision = {
	AcceptMatch: "accept_match",
	SplitMatch: "split_match",
	KeepLocal: "keep_local",
	KeepRemote: "keep_remote",
	KeepBoth: "keep_both",
	CustomEdit: "custom_edit",
} as const;

export type MergeItemDecision =
	(typeof MergeItemDecision)[keyof typeof MergeItemDecision];

export const WrapperRootDecision = {
	ReanchorToInnerRoot: "reanchor_to_inner_root",
	SyncWrapperToCloud: "sync_wrapper_to_cloud",
	FlattenWrapperLocally: "flatten_wrapper_locally",
} as const;

export type WrapperRootDecision =
	(typeof WrapperRootDecision)[keyof typeof WrapperRootDecision];

export const WrapperRootResolution = {
	Pending: "pending",
	...WrapperRootDecision,
} as const;

export type WrapperRootResolution =
	(typeof WrapperRootResolution)[keyof typeof WrapperRootResolution];

export const MergeBulkActionKind = {
	AcceptAllSuggested: "accept_all_suggested",
	ResolveConflictsKeepLocal: "resolve_conflicts_keep_local",
	ResolveConflictsKeepRemote: "resolve_conflicts_keep_remote",
	ResolveConflictsKeepBoth: "resolve_conflicts_keep_both",
	ResolveTitleConflictsKeepRemote: "resolve_title_conflicts_keep_remote",
	ResolveTitleConflictsKeepLocal: "resolve_title_conflicts_keep_local",
} as const;

export type MergeBulkActionKind =
	(typeof MergeBulkActionKind)[keyof typeof MergeBulkActionKind];

export const LocalApplyOpKind = {
	Create: "create",
	Update: "update",
	Move: "move",
	Delete: "delete",
} as const;

export type LocalApplyOpKind =
	(typeof LocalApplyOpKind)[keyof typeof LocalApplyOpKind];

export interface SyncPeerBindingView {
	id: string;
	peerId: string;
	libraryId: string;
	profileId: string | null;
	remoteSubtreeRootId: string;
	localAnchorExternalId: string;
	localAnchorKind: LocalBookmarkAnchorKind;
	localAnchorTitle: string;
	direction: SyncDirection;
	enabled: boolean;
	/** `0` until the first acknowledged sync. */
	baseClock: number;
	lastSyncedAt: string | null;
}

export interface ListSyncBindingsRequest {
	peerId: string;
	libraryId?: string | null;
}

export interface SyncBindingsResponse {
	bindings: SyncPeerBindingView[];
}

export interface UpsertSyncBindingRequest {
	peerId: string;
	libraryId: string;
	profileId?: string | null;
	/** Defaults to the library's own root. */
	remoteSubtreeRootId?: string | null;
	localAnchorExternalId: string;
	localAnchorKind: LocalBookmarkAnchorKind;
	localAnchorTitle: string;
	direction?: SyncDirection;
	enabled?: boolean;
}

export interface DeleteSyncBindingResponse {
	deleted: boolean;
	id: string;
}

export interface LocalNodeSnapshot {
	clientExternalId: string;
	parentClientExternalId: string;
	nodeType: LocalNodeType;
	title: string;
	url: string | null;
	index: number;
}

export interface SyncPreviewRequest {
	expectedScope?: { peerId: string; remoteSubtreeRootId: string };
	observationScopedIds?: boolean;
	selection?: SyncSelection;
	createMetadata?: Record<string, BookmarkMetadataPatch>;
	localSnapshotComplete: boolean;
	canCreateSeparators: boolean;
	bindingId: string;
	profileId?: string | null;
	directionOverride?: SyncDirection | null;
	localAnchorExternalId: string;
	/** What is below the anchor; the anchor itself is left out. */
	localNodes: LocalNodeSnapshot[];
}

export interface SyncMergePlanSummaryView {
	autoResolvedCount: number;
	suggestedCount: number;
	hardConflictCount: number;
	resolvedConflictCount: number;
	serverCreates: number;
	serverUpdates: number;
	serverMoves: number;
	serverDeletes: number;
	localCreates: number;
	localUpdates: number;
	localMoves: number;
	localDeletes: number;
}

export interface WrapperRootSuggestionView {
	suggestionId: string;
	wrapperExternalId: string;
	wrapperTitle: string;
	innerExternalId: string;
	coveredNodeCount: number;
	/** From 0 to 1. */
	coverageRatio: number;
	resolution: WrapperRootResolution;
}

export interface MergeItemStateView {
	title: string;
	url: string | null;
	parentPath: string;
}

export interface MergePlanItemView {
	itemId: string;
	tier: MergeItemTier;
	action: MergeItemAction;
	conflictKind: MergeConflictKind | null;
	nodeType: LocalNodeType;
	serverNodeId: string | null;
	clientExternalId: string | null;
	mergedParentItemId: string | null;
	mergedTitle: string;
	mergedUrl: string | null;
	/** From 0 to 1. */
	confidence: number;
	matchReason: string | null;
	/** `kind` or `kind:value`; the server adds kinds independently. */
	evidence: string[];
	baseState: MergeItemStateView | null;
	localState: MergeItemStateView | null;
	remoteState: MergeItemStateView | null;
	resolution: MergeItemDecision | null;
	allowedResolutions: MergeItemDecision[];
}

export interface SyncMergePlanResponse {
	planId: string;
	bindingId: string;
	libraryId: string;
	profileId: string;
	direction: SyncDirection;
	status: MergePlanStatus;
	baseClock: number;
	remoteClock: number;
	isInitialReconcile: boolean;
	expiresAt: string;
	summary: SyncMergePlanSummaryView;
	wrapperRootSuggestion: WrapperRootSuggestionView | null;
	items: MergePlanItemView[];
}

export interface SyncItemResolutionInput {
	itemId: string;
	decision: MergeItemDecision;
	customTitle?: string | null;
	customUrl?: string | null;
	customParentItemId?: string | null;
}

export interface SyncBulkActionInput {
	kind: MergeBulkActionKind;
	conflictKindFilter: MergeConflictKind | null;
}

export interface SyncResolvePlanRequest {
	itemResolutions: SyncItemResolutionInput[];
	wrapperDecision: WrapperRootDecision | null;
	bulkAction: SyncBulkActionInput | null;
	/** Drops every decision made on the plan, the wrapper's too. */
	clearResolutions?: boolean;
	/** Drops the decisions of these `itemId`s, or of a wrapper's `suggestionId`. */
	resetItemIds?: string[];
}

export interface SyncApplyPlanRequest {
	confirm: boolean;
}

export interface LocalApplyOp {
	opId: string;
	kind: LocalApplyOpKind;
	phase: number;
	serverNodeId: string;
	/** `null` for a node this browser does not have yet. */
	clientExternalId: string | null;
	parentServerNodeId: string | null;
	parentClientExternalId: string | null;
	nodeType: LocalNodeType;
	title: string;
	url: string | null;
	targetIndex: number;
}

export interface SyncApplyResponse {
	applied: boolean;
	planId: string;
	bindingId: string;
	newClock: number;
	/** Set when the plan moved the binding to another local folder. */
	updatedLocalAnchorExternalId: string | null;
	serverCreatedMappings: PeerNodeMappingView[];
	reconciledMappings: PeerNodeMappingView[];
	localApplyOps: LocalApplyOp[];
}

export interface LocalCreatedMapping {
	serverNodeId: string;
	clientExternalId: string;
}

export interface PeerTreeOutput {
	anchorId: string;
	nodes: LocalNodeSnapshot[];
	createdMappings: LocalCreatedMapping[];
	appliedClock: number;
}

export interface SyncAckPlanRequest {
	appliedClock: number;
	localCreatedMappings: LocalCreatedMapping[];
	finalLocalNodes: LocalNodeSnapshot[];
}

export interface SyncAckPlanResponse {
	acked: boolean;
	baseClock: number;
	cursor: SyncPeerProgress;
}

export interface SyncPreviewCounts {
	plannedChanges: number;
	openConflicts: number;
	planId: string | null;
}

export interface AmagiSyncApi {
	registerPeer(request: RegisterPeerRequest): Promise<RegisterPeerResponse>;
	startSession(
		request: SyncSessionStartRequest,
	): Promise<SyncSessionStartResponse>;
	rebuildMappings(
		request: RebuildMappingsRequest,
	): Promise<RebuildMappingsResponse>;
	listSyncBindings(
		request: ListSyncBindingsRequest,
	): Promise<SyncBindingsResponse>;
	upsertSyncBinding(
		request: UpsertSyncBindingRequest,
	): Promise<SyncPeerBindingView>;
	deleteSyncBinding(options: {
		bindingId: string;
	}): Promise<DeleteSyncBindingResponse>;
	previewSummary(options: {
		request: SyncPreviewRequest;
		prepareIfReady: boolean;
	}): Promise<SyncPreviewCounts>;
	previewSyncPlan(request: SyncPreviewRequest): Promise<SyncMergePlanResponse>;
	getSyncPlan(options: { planId: string }): Promise<SyncMergePlanResponse>;
	resolveSyncPlan(options: {
		planId: string;
		request: SyncResolvePlanRequest;
	}): Promise<SyncMergePlanResponse>;
	applySyncPlan(options: {
		planId: string;
		request: SyncApplyPlanRequest;
	}): Promise<SyncApplyResponse>;
	ackSyncPlan(options: {
		planId: string;
		request: SyncAckPlanRequest;
	}): Promise<SyncAckPlanResponse>;
}
