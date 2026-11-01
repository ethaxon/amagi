import type {
	WebAuthnAssertionJson,
	WebAuthnRegistrationJson,
} from "../auth/webauthn";
import type {
	BookmarkMetadata,
	BookmarkMetadataPatch,
} from "../bookmarks/metadata";
import type { SpokeDetailView } from "../spoke/views";
import type { SyncDirection } from "../sync/preset";
import {
	type SyncConflictPolicy,
	type SyncProfileDetailView,
	type SyncProfileMode,
	type SyncRuleAction,
	SyncRuleMatcherType,
} from "../sync/profile";
import type { PeerUpdate, SyncPeerWithSpokeView } from "../sync-peer";

export type { SpokeDetailView } from "../spoke/views";
export * from "../sync/profile";
export type {
	PeerUpdate,
	SyncPeerDetailView,
	SyncPeerLibraryProgress,
	SyncPeerWithSpokeView,
} from "../sync-peer";

export interface LibraryFields {
	id: string;
	name: string;
	currentRevisionClock: number;
	createdAt: string;
	updatedAt: string;
}

export interface NormalLibrary extends LibraryFields {
	kind: "normal";
}
export interface VaultLibrary extends LibraryFields {
	kind: "vault";
}
export type Library = NormalLibrary | VaultLibrary;
export type AppCoreBookmarkNodeType = "folder" | "bookmark" | "separator";

export interface AppCoreBookmarkNodeView {
	id: string;
	libraryId: string;
	parentId: string | null;
	nodeType: AppCoreBookmarkNodeType;
	title: string;
	url: string | null;
	urlNormalized: string | null;
	sortKey: string;
	isDeleted: boolean;
	createdAt: string;
	updatedAt: string;
	meta?: BookmarkMetadata;
}

export interface AppCoreEnrichNodeInput {
	/** Otherwise notes that are already there stay. */
	overwriteDescription?: boolean;
	fetchFavicon?: boolean;
}

export interface AppCoreEnrichNodeResponse {
	node: AppCoreBookmarkNodeView;
	fetched: {
		pageTitle: string | null;
		description: string | null;
		canonicalUrl: string | null;
		faviconAssetId: string | null;
		/** The rest is stored even when the icon could not be. */
		faviconError: string | null;
	};
}

export interface AppCoreBookmarkNodeDetailView<L extends Library = Library> {
	library: L;
	node: AppCoreBookmarkNodeView;
}

export interface AppCoreLibraryTreeView<L extends Library = Library> {
	library: L;
	nodes: AppCoreBookmarkNodeView[];
}

export interface AppCoreCreateLibraryInput {
	name: string;
	kind: "normal";
}

export interface AppCoreUpdateLibraryInput {
	name: string;
}

export interface AppCoreDeletedView {
	deleted: boolean;
	id: string;
}

export interface AppCoreCreateSyncProfileInput {
	name: string;
	mode: SyncProfileMode;
	/** The server refuses one on a manual profile. */
	scheduleIntervalMinutes?: number | null;
	defaultDirection: SyncDirection;
	conflictPolicy: SyncConflictPolicy;
}

export interface AppCoreUpdateSyncProfileInput {
	name?: string;
	enabled?: boolean;
	mode?: SyncProfileMode;
	scheduleIntervalMinutes?: number | null;
	defaultDirection?: SyncDirection;
	conflictPolicy?: SyncConflictPolicy;
}

export interface AppCoreSimulateSyncProfileInput {
	libraryId: string;
	peerId?: string;
}

export const AppCoreNodeProjection = {
	Include: "include",
	Readonly: "readonly",
	Exclude: "exclude",
} as const;

export type AppCoreNodeProjection =
	(typeof AppCoreNodeProjection)[keyof typeof AppCoreNodeProjection];

export const AppCoreLibraryProjection = {
	Include: "include",
	Readonly: "readonly",
	Excluded: "excluded",
} as const;

export type AppCoreLibraryProjection =
	(typeof AppCoreLibraryProjection)[keyof typeof AppCoreLibraryProjection];

/** What decided a node's projection: a rule matcher, or one of two fallbacks. */
export const AppCoreProjectionMatch = {
	...SyncRuleMatcherType,
	Default: "default",
	VaultExcluded: "vault_excluded",
} as const;

export type AppCoreProjectionMatch =
	(typeof AppCoreProjectionMatch)[keyof typeof AppCoreProjectionMatch];

export interface AppCoreSimulatedTargetMatchView {
	peerId: string;
	matched: boolean;
	score: number;
	isSelectedProfile: boolean;
}

export interface AppCoreSimulatedNodeView {
	nodeId: string;
	parentId: string | null;
	nodeType: AppCoreBookmarkNodeType;
	title: string;
	url: string | null;
	path: string[];
	tags: string[];
	projection: AppCoreNodeProjection;
	matchedRuleId: string | null;
	matchedBy: AppCoreProjectionMatch;
}

export interface AppCoreSimulateSyncProfileView {
	profileId: string;
	profileName: string;
	defaultDirection: SyncDirection;
	libraryId: string;
	libraryName: string;
	libraryKind: string;
	libraryProjection: AppCoreLibraryProjection;
	/** Vault contents are never read, so the rest is empty. */
	vaultExcluded: boolean;
	/** `null` unless a sync peer was asked about. */
	targetMatch: AppCoreSimulatedTargetMatchView | null;
	summary: {
		totalNodes: number;
		includedCount: number;
		readonlyCount: number;
		excludedCount: number;
	};
	nodes: AppCoreSimulatedNodeView[];
}

export interface AppCoreCreateSyncProfileTargetInput {
	platform?: string;
	spokeType?: string;
	spokeId?: string;
	browserFamily?: string;
	peerId?: string;
}

export interface AppCoreCreateSyncProfileRuleInput {
	ruleOrder: number;
	action: SyncRuleAction;
	matcherType: SyncRuleMatcherType;
	matcherValue: string;
	options?: Record<string, unknown>;
}

export interface AppCoreUpdateSyncProfileRuleInput {
	ruleOrder?: number;
	action?: SyncRuleAction;
	matcherType?: SyncRuleMatcherType;
	matcherValue?: string;
	options?: Record<string, unknown>;
}

export interface AppCoreCreateNodeInput {
	parentId: string;
	nodeType: AppCoreBookmarkNodeType;
	title: string;
	url?: string;
	sortKey?: string;
	/** Stored together with the node; separators carry none. */
	meta?: BookmarkMetadataPatch;
}

/** The server refuses a batch with more items than this. */
export const BATCH_CREATE_NODES_LIMIT = 200;

export interface AppCoreBatchCreateNodeItem {
	title: string;
	url: string;
	meta?: BookmarkMetadataPatch;
}

export interface AppCoreBatchCreateNodesInput {
	parentId: string;
	/** Creates this folder under `parentId` and puts the items there. */
	folderTitle?: string;
	/** Compares with the folder the items land in and with each other. */
	skipDuplicateUrls: boolean;
	items: AppCoreBatchCreateNodeItem[];
}

export interface AppCoreBatchCreateNodesResponse {
	folder: AppCoreBookmarkNodeView | null;
	created: AppCoreBookmarkNodeView[];
	skippedDuplicates: number;
}

export interface AppCoreUpdateNodeInput {
	title?: string;
	url?: string;
	sortKey?: string;
}

export interface AppCoreMoveNodeInput {
	parentId: string;
	sortKey?: string;
}

export interface AppCoreRestoreNodeInput {
	/** Also restores every deleted item inside a folder. */
	recursive?: boolean;
}

/** The server refuses a batch with more nodes than this. */
export const BATCH_NODES_LIMIT = 200;

export const AppCoreBatchActionType = {
	Move: "move",
	Delete: "delete",
	Restore: "restore",
	AddTags: "add_tags",
	RemoveTags: "remove_tags",
	SetStarred: "set_starred",
} as const;

export type AppCoreBatchActionType =
	(typeof AppCoreBatchActionType)[keyof typeof AppCoreBatchActionType];

export type AppCoreBatchNodesAction =
	| { type: typeof AppCoreBatchActionType.Move; parentId: string }
	| { type: typeof AppCoreBatchActionType.Delete; recursive: boolean }
	| { type: typeof AppCoreBatchActionType.Restore; recursive: boolean }
	| { type: typeof AppCoreBatchActionType.AddTags; tags: string[] }
	| { type: typeof AppCoreBatchActionType.RemoveTags; tags: string[] }
	| { type: typeof AppCoreBatchActionType.SetStarred; starred: boolean };

export interface AppCoreBatchNodesInput {
	libraryId: string;
	nodeIds: string[];
	action: AppCoreBatchNodesAction;
}

export interface AppCoreBatchNodesResponse {
	libraryId: string;
	action: AppCoreBatchActionType;
	affectedCount: number;
	nodes: AppCoreBookmarkNodeView[];
}

export interface AppCoreDuplicateItemView {
	node: AppCoreBookmarkNodeView;
	/** Containing folders from the library root down. */
	path: string[];
}

export interface AppCoreDuplicateGroupView {
	normalizedUrl: string;
	suggestedKeepNodeId: string;
	items: AppCoreDuplicateItemView[];
}

export interface AppCoreLibraryDuplicatesView {
	libraryId: string;
	totalGroups: number;
	totalDuplicateNodes: number;
	groups: AppCoreDuplicateGroupView[];
}

/** The server refuses to remove more copies than this at once. */
export const MERGE_DUPLICATES_LIMIT = 200;

export interface AppCoreMergeDuplicatesInput {
	keepNodeId: string;
	removeNodeIds: string[];
	mergeMeta: boolean;
}

export interface AppCoreMergeDuplicatesResponse {
	keepNode: AppCoreBookmarkNodeView;
	removedNodeIds: string[];
}

export const AppCoreConflictState = {
	Open: "open",
	Resolved: "resolved",
	All: "all",
} as const;

export type AppCoreConflictState =
	(typeof AppCoreConflictState)[keyof typeof AppCoreConflictState];

export const AppCoreConflictResolution = {
	KeepServer: "keep_server",
	KeepLocal: "keep_local",
	DuplicateBoth: "duplicate_both",
	SkipOrExclude: "skip_or_exclude",
	MarkResolved: "mark_resolved",
} as const;

export type AppCoreConflictResolution =
	(typeof AppCoreConflictResolution)[keyof typeof AppCoreConflictResolution];

export interface AppCoreSyncConflictView {
	id: string;
	peerId: string;
	browserFamily: string;
	peerName: string;
	libraryId: string;
	libraryName: string;
	conflictType: string;
	/** `all` is only a filter; a conflict itself is open or resolved. */
	state: Exclude<AppCoreConflictState, typeof AppCoreConflictState.All>;
	summary: string;
	details: Record<string, unknown>;
	createdAt: string;
	resolvedAt: string | null;
	resolvedBy: string | null;
	resolution: AppCoreConflictResolution | null;
	resolutionNote: string | null;
	/** What resolving it changed; `null` when it only recorded the choice. */
	executedAction: Record<string, unknown> | null;
}

export interface AppCoreListConflictsOptions {
	state?: AppCoreConflictState;
	libraryId?: string;
	peerId?: string;
}

export interface AppCoreResolveConflictInput {
	resolution: AppCoreConflictResolution;
	note?: string;
	/** Also carries the resolution out, in the same transaction. */
	execute?: boolean;
}

export const AppCoreSyncPreviewStatus = {
	Pending: "pending",
	Applied: "applied",
	Conflicted: "conflicted",
	Expired: "expired",
} as const;

export type AppCoreSyncPreviewStatus =
	(typeof AppCoreSyncPreviewStatus)[keyof typeof AppCoreSyncPreviewStatus];

export interface AppCoreSyncPreviewHistoryItemView {
	id: string;
	peerId: string;
	browserFamily: string;
	resolvedNameSnapshot: string;
	libraryId: string;
	libraryName: string;
	baseClock: number;
	toClock: number;
	status: AppCoreSyncPreviewStatus;
	summary: {
		serverToLocal: number;
		localToServerAccepted: number;
		conflicts: number;
	};
	expiresAt: string;
	createdAt: string;
	appliedAt: string | null;
}

export interface AppCoreListSyncPreviewsOptions {
	bindingId?: string;
	libraryId?: string;
	peerId?: string;
	limit?: number;
}

export interface AppCoreSearchBookmarksOptions {
	q?: string;
	libraryId?: string;
	/** A result carries every one of these. */
	tags?: readonly string[];
	starred?: boolean;
	/** Adds the vault libraries that are unlocked right now. */
	includeVault?: boolean;
	limit?: number;
	cursor?: string;
}

export interface AppCoreSearchResultItemView {
	libraryKind: Library["kind"];
	node: AppCoreBookmarkNodeView;
	libraryName: string;
	/** Containing folders from the library root down. */
	path: string[];
}

export interface AppCoreSearchBookmarksResponse {
	items: AppCoreSearchResultItemView[];
	totalCount: number;
	nextCursor: string | null;
}

export interface AppCoreLookupNodesByUrlOptions {
	url: string;
	libraryId?: string;
	/** Adds the vault libraries that are unlocked right now. */
	includeVault?: boolean;
}

export interface AppCoreLookupNodesByUrlResponse {
	normalizedUrl: string;
	/** Newest first; deleted items are left out. */
	matches: AppCoreSearchResultItemView[];
}

export interface AppCoreAuditEventView {
	id: string;
	/** Open vocabulary; the server adds types independently. */
	eventType: string;
	userId: string;
	spokeId: string | null;
	resolvedNameSnapshot: string | null;
	peerId: string | null;
	browserFamily: string | null;
	libraryId: string | null;
	libraryName: string | null;
	payload: Record<string, unknown>;
	createdAt: string;
}

export interface AppCoreListAuditEventsOptions {
	eventType?: string;
	libraryId?: string;
	peerId?: string;
	limit?: number;
}

export const AppCoreExternalImportFormat = {
	RaindropCsv: "raindrop_csv",
	RaindropJson: "raindrop_json",
	PinboardJson: "pinboard_json",
	PocketJson: "pocket_json",
} as const;

export type AppCoreExternalImportFormat =
	(typeof AppCoreExternalImportFormat)[keyof typeof AppCoreExternalImportFormat];

export const AppCoreWebAuthnRpMode = {
	Origin: "origin",
	Shared: "shared",
} as const;

export type AppCoreWebAuthnRpMode =
	(typeof AppCoreWebAuthnRpMode)[keyof typeof AppCoreWebAuthnRpMode];

export const AppCoreWebAuthnUnavailableReason = {
	OriginMismatch: "origin_mismatch",
	ExtensionMismatch: "extension_mismatch",
	OriginNotAllowed: "origin_not_allowed",
} as const;

export type AppCoreWebAuthnUnavailableReason =
	(typeof AppCoreWebAuthnUnavailableReason)[keyof typeof AppCoreWebAuthnUnavailableReason];

export interface AppCoreWebAuthnAvailabilityView {
	available: boolean;
	matchMode: AppCoreWebAuthnRpMode | null;
	unavailableReason: AppCoreWebAuthnUnavailableReason | null;
}

export interface AppCoreWebAuthnCredentialView {
	id: string;
	nickname: string | null;
	transports: string[];
	rpId: string;
	origin: string;
	availability: AppCoreWebAuthnAvailabilityView;
	createdAt: string;
	updatedAt: string;
}

export interface AppCoreListWebAuthnCredentialsOptions {
	/** Optional display-only origin hint when the browser omits Origin on same-origin GET. */
	origin?: string;
}

export interface AppCoreWebAuthnRegisterStartInput {
	nickname?: string;
	/** Required once the account has any vault factor; good for one use. */
	stepUpToken?: string;
	/** Scheme A (`origin`, primary) or Scheme B (`shared` Dashboard RP ID). */
	rpMode?: AppCoreWebAuthnRpMode;
}

export interface AppCoreWebAuthnStepUpStartInput {
	rpId?: string;
}

export interface AppCoreWebAuthnStepUpStartResponse {
	challengeId: string;
	rpId: string;
	matchMode: AppCoreWebAuthnRpMode;
	publicKey: PublicKeyCredentialRequestOptionsJSON;
}

export interface AppCoreWebAuthnStepUpFinishInput {
	challengeId: string;
	credential: WebAuthnAssertionJson;
}

export interface AppCoreWebAuthnStepUpView {
	stepUpToken: string;
	expiresAt: string;
}

export interface AppCoreWebAuthnRegisterStartResponse {
	challengeId: string;
	rpId: string;
	origin: string;
	rpMode: AppCoreWebAuthnRpMode;
	publicKey: PublicKeyCredentialCreationOptionsJSON;
}

export interface AppCoreWebAuthnRegisterFinishInput {
	challengeId: string;
	nickname?: string;
	credential: WebAuthnRegistrationJson;
}

/** Deleting a passkey or modifying TOTP spends a single-use step-up token. */
export interface AppCoreStepUpTokenOptions {
	stepUpToken: string;
}

export type AppCoreDeleteWebAuthnCredentialOptions = AppCoreStepUpTokenOptions;

/** Carries the proof above; kept out of the URL and body. */
export const STEP_UP_TOKEN_HEADER = "X-Amagi-Step-Up-Token";

export type AppCoreWebAuthnCredentialDeletedView = AppCoreDeletedView;

export interface AppCoreTotpStatusView {
	enabled: boolean;
	createdAt: string | null;
	lastUsedAt: string | null;
	recoveryCodesRemaining: number;
	recoveryCodesTotal: number;
}

export interface AppCoreTotpSetupStartInput {
	stepUpToken?: string;
}

export interface AppCoreTotpSetupStartResponse {
	setupId: string;
	secret: string;
	otpauthUri: string;
	issuer: string;
	accountName: string;
	digits: number;
	periodSeconds: number;
	expiresAt: string;
}

export interface AppCoreTotpSetupFinishInput {
	setupId: string;
	code: string;
}

export interface AppCoreTotpSetupFinishResponse {
	status: AppCoreTotpStatusView;
	recoveryCodes: string[];
	stepUpToken: string;
	stepUpExpiresAt: string;
}

export interface AppCoreTotpVerifyInput {
	code?: string;
	recoveryCode?: string;
}

export interface AppCoreTotpStepUpResponse {
	stepUpToken: string;
	expiresAt: string;
	method: "totp" | "recovery_code";
	recoveryCodesRemaining: number;
}

export interface AppCoreTotpRecoveryCodesResponse {
	recoveryCodes: string[];
	recoveryCodesRemaining: number;
	recoveryCodesTotal: number;
}

export interface AppCoreTotpDisableResponse {
	disabled: boolean;
}

export interface AppCoreNativeResourceGrant {
	grant: string;
	issuedAt: string;
	expiresAt: string;
	childTtlSeconds: number;
}

export interface AppCoreVaultConfigView {
	origin: string;
	rpId: string;
	rpName: string;
	/** Whether the server WebAuthn policy accepts the calling origin. */
	callerOriginAllowed: boolean;
	unlockTtlSeconds: number;
}

export interface AppCoreGetVaultConfigOptions {
	/** Optional display-only origin hint when the browser omits Origin on same-origin GET. */
	origin?: string;
}

export type AppCoreVaultLibrarySummaryView = VaultLibrary & VaultAccess;
export type VaultAccess =
	| {
			unlocked: false;
			unlockSessionId: null;
			expiresAt: null;
			authMethod: null;
	  }
	| {
			unlocked: true;
			unlockSessionId: string;
			expiresAt: string;
			authMethod: string | null;
	  };

export interface AppCoreCreateVaultLibraryInput {
	name: string;
}

export interface AppCoreVaultUnlockStartInput {
	rpId?: string;
}

export interface AppCoreVaultUnlockStartResponse {
	challengeId: string;
	libraryId: string;
	rpId: string;
	matchMode: AppCoreWebAuthnRpMode;
	publicKey: PublicKeyCredentialRequestOptionsJSON;
}

export interface AppCoreVaultUnlockFinishInput {
	challengeId: string;
	credential: WebAuthnAssertionJson;
}

export interface AppCoreVaultUnlockSessionView {
	unlockSessionId: string;
	libraryId: string;
	authMethod: string;
	acr: string | null;
	amr: string[];
	expiresAt: string;
	createdAt: string;
}

export interface AppCoreVaultLockedView {
	libraryId: string;
	locked: boolean;
}

export interface LibraryOperations<L extends Library> {
	getNode(nodeId: string): Promise<AppCoreBookmarkNodeDetailView<L>>;
	updateLibrary(
		libraryId: string,
		input: AppCoreUpdateLibraryInput,
	): Promise<L>;
	deleteLibrary(libraryId: string): Promise<AppCoreDeletedView>;
	getLibraryTree(libraryId: string): Promise<AppCoreLibraryTreeView<L>>;
	createNode(options: {
		libraryId: string;
		input: AppCoreCreateNodeInput;
	}): Promise<AppCoreBookmarkNodeView>;
	/** All or nothing, apart from the duplicates it was asked to skip. */
	batchCreateNodes(options: {
		libraryId: string;
		input: AppCoreBatchCreateNodesInput;
	}): Promise<AppCoreBatchCreateNodesResponse>;
	updateNode(options: {
		nodeId: string;
		input: AppCoreUpdateNodeInput;
	}): Promise<AppCoreBookmarkNodeView>;
	updateNodeMeta(options: {
		nodeId: string;
		input: BookmarkMetadataPatch;
	}): Promise<AppCoreBookmarkNodeView>;
	moveNode(options: {
		nodeId: string;
		input: AppCoreMoveNodeInput;
	}): Promise<AppCoreBookmarkNodeView>;
	deleteNode(options: {
		nodeId: string;
		input?: { recursive?: boolean };
	}): Promise<AppCoreBookmarkNodeView>;
	restoreNode(
		nodeId: string,
		input?: AppCoreRestoreNodeInput,
	): Promise<AppCoreBookmarkNodeView>;
	/** One transaction: every node changes, or none does. */
	batchNodes(input: AppCoreBatchNodesInput): Promise<AppCoreBatchNodesResponse>;
	listLibraryDuplicates(
		libraryId: string,
	): Promise<AppCoreLibraryDuplicatesView>;
	mergeLibraryDuplicates(
		libraryId: string,
		input: AppCoreMergeDuplicatesInput,
	): Promise<AppCoreMergeDuplicatesResponse>;
}
export interface AppCoreApi extends LibraryOperations<NormalLibrary> {
	readonly vaultLibraries: LibraryOperations<VaultLibrary>;

	decodeBookmarks(input: {
		format: AppCoreExternalImportFormat;
		content: string;
	}): Promise<{
		nodes: import("../sync/peer-tree").BookmarkTransferNode[];
		warnings: string[];
	}>;
	readonly syncPlans: Pick<
		import("../sync/api-client").AmagiSyncApiClient,
		| "listSyncBindings"
		| "upsertSyncBinding"
		| "getSyncPlan"
		| "previewSyncPlan"
		| "resolveSyncPlan"
		| "applySyncPlan"
		| "getPeerTree"
		| "ackSyncPlan"
	>;
	listLibraries(): Promise<NormalLibrary[]>;
	listSyncProfiles(): Promise<SyncProfileDetailView[]>;
	createLibrary(
		input: AppCoreCreateLibraryInput,
	): Promise<AppCoreLibraryTreeView<NormalLibrary>>;
	createSyncProfile(
		input: AppCoreCreateSyncProfileInput,
	): Promise<SyncProfileDetailView>;
	deleteSyncProfile(profileId: string): Promise<AppCoreDeletedView>;
	updateSyncProfile(options: {
		profileId: string;
		input: AppCoreUpdateSyncProfileInput;
	}): Promise<SyncProfileDetailView>;
	/** Where every item of a library would land under a profile; changes nothing. */
	simulateSyncProfile(
		profileId: string,
		input: AppCoreSimulateSyncProfileInput,
	): Promise<AppCoreSimulateSyncProfileView>;
	createSyncProfileTarget(options: {
		profileId: string;
		input: AppCoreCreateSyncProfileTargetInput;
	}): Promise<SyncProfileDetailView>;
	deleteSyncProfileTarget(options: {
		profileId: string;
		targetId: string;
	}): Promise<SyncProfileDetailView>;
	createSyncProfileRule(options: {
		profileId: string;
		input: AppCoreCreateSyncProfileRuleInput;
	}): Promise<SyncProfileDetailView>;
	updateSyncProfileRule(options: {
		profileId: string;
		ruleId: string;
		input: AppCoreUpdateSyncProfileRuleInput;
	}): Promise<SyncProfileDetailView>;
	deleteSyncProfileRule(options: {
		profileId: string;
		ruleId: string;
	}): Promise<SyncProfileDetailView>;
	/** The server reads the bookmark's page; it refuses for vaults. */
	enrichNode(
		nodeId: string,
		input?: AppCoreEnrichNodeInput,
	): Promise<AppCoreEnrichNodeResponse>;
	/** Issues a short-lived primary Macaroon V2JSON grant for local native-resource attenuation. */
	issueResourceGrant(options?: {
		signal?: AbortSignal;
	}): Promise<AppCoreNativeResourceGrant>;
	searchBookmarks(
		options?: AppCoreSearchBookmarksOptions,
	): Promise<AppCoreSearchBookmarksResponse>;
	/** Where an address is already saved, however it is spelled. */
	lookupNodesByUrl(
		options: AppCoreLookupNodesByUrlOptions,
	): Promise<AppCoreLookupNodesByUrlResponse>;
	listSpokes(): Promise<SpokeDetailView[]>;
	createPeer(
		input: import("../sync-peer").CreatePeerInput,
	): Promise<import("../sync-peer").SyncPeerView>;
	updatePeer(options: { peerId: string; input: PeerUpdate }): Promise<void>;
	listSyncPeers(): Promise<SyncPeerWithSpokeView[]>;
	listConflicts(
		options?: AppCoreListConflictsOptions,
	): Promise<AppCoreSyncConflictView[]>;
	resolveConflict(options: {
		conflictId: string;
		input: AppCoreResolveConflictInput;
	}): Promise<AppCoreSyncConflictView>;
	listSyncPreviews(
		options?: AppCoreListSyncPreviewsOptions,
	): Promise<AppCoreSyncPreviewHistoryItemView[]>;
	listAuditEvents(
		options?: AppCoreListAuditEventsOptions,
	): Promise<AppCoreAuditEventView[]>;
	listWebAuthnCredentials(
		options?: AppCoreListWebAuthnCredentialsOptions,
	): Promise<AppCoreWebAuthnCredentialView[]>;
	/** Proves presence of a registered passkey before vault factor changes. */
	startWebAuthnStepUp(
		input?: AppCoreWebAuthnStepUpStartInput,
	): Promise<AppCoreWebAuthnStepUpStartResponse>;
	finishWebAuthnStepUp(
		input: AppCoreWebAuthnStepUpFinishInput,
	): Promise<AppCoreWebAuthnStepUpView>;
	startWebAuthnRegistration(
		input: AppCoreWebAuthnRegisterStartInput,
	): Promise<AppCoreWebAuthnRegisterStartResponse>;
	finishWebAuthnRegistration(
		input: AppCoreWebAuthnRegisterFinishInput,
	): Promise<AppCoreWebAuthnCredentialView>;
	deleteWebAuthnCredential(
		credentialId: string,
		options: AppCoreDeleteWebAuthnCredentialOptions,
	): Promise<AppCoreWebAuthnCredentialDeletedView>;
	getTotpStatus(): Promise<AppCoreTotpStatusView>;
	startTotpSetup(
		input?: AppCoreTotpSetupStartInput,
	): Promise<AppCoreTotpSetupStartResponse>;
	finishTotpSetup(
		input: AppCoreTotpSetupFinishInput,
	): Promise<AppCoreTotpSetupFinishResponse>;
	totpStepUp(input: AppCoreTotpVerifyInput): Promise<AppCoreTotpStepUpResponse>;
	regenerateTotpRecoveryCodes(
		options: AppCoreStepUpTokenOptions,
	): Promise<AppCoreTotpRecoveryCodesResponse>;
	disableTotp(
		options: AppCoreStepUpTokenOptions,
	): Promise<AppCoreTotpDisableResponse>;
	/** On-demand Vault client configuration queried by the Vault view. */
	getVaultConfig(
		options?: AppCoreGetVaultConfigOptions,
	): Promise<AppCoreVaultConfigView>;
	/** Vault libraries never appear in `listLibraries`. */
	listVaultLibraries(): Promise<AppCoreVaultLibrarySummaryView[]>;
	createVaultLibrary(
		input: AppCoreCreateVaultLibraryInput,
	): Promise<AppCoreVaultLibrarySummaryView>;
	startVaultUnlock(
		libraryId: string,
		input?: AppCoreVaultUnlockStartInput,
	): Promise<AppCoreVaultUnlockStartResponse>;
	finishVaultUnlock(options: {
		libraryId: string;
		input: AppCoreVaultUnlockFinishInput;
	}): Promise<AppCoreVaultUnlockSessionView>;
	unlockVaultWithTotp(options: {
		libraryId: string;
		input: AppCoreTotpVerifyInput;
	}): Promise<AppCoreVaultUnlockSessionView>;
	lockVaultLibrary(libraryId: string): Promise<AppCoreVaultLockedView>;
}

export interface ApiClientFactoryOptions {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
	hasAuthorization: boolean;
}

export type AppCoreApiClientFactory = (
	options: ApiClientFactoryOptions,
) => AppCoreApi | null;
