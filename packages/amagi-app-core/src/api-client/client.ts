import type { BookmarkMetadataPatch } from "../bookmarks/metadata";
import type { HttpService } from "../http/service";
import { apiBaseUrlError } from "../server-connection/settings";
import { AmagiSyncApiClient } from "../sync/api-client";
import type { Library, LibraryOperations, VaultLibrary } from "./contract";
import {
	type AppCoreApi,
	type AppCoreApiClientFactory,
	type AppCoreAuditEventView,
	type AppCoreBatchCreateNodesInput,
	type AppCoreBatchCreateNodesResponse,
	type AppCoreBatchNodesInput,
	type AppCoreBatchNodesResponse,
	type AppCoreBookmarkNodeDetailView,
	type AppCoreBookmarkNodeView,
	type AppCoreCreateLibraryInput,
	type AppCoreCreateNodeInput,
	type AppCoreCreateSyncProfileInput,
	type AppCoreCreateSyncProfileRuleInput,
	type AppCoreCreateSyncProfileTargetInput,
	type AppCoreCreateVaultLibraryInput,
	type AppCoreDeletedView,
	type AppCoreDeleteWebAuthnCredentialOptions,
	type AppCoreEnrichNodeInput,
	type AppCoreEnrichNodeResponse,
	type AppCoreGetVaultConfigOptions,
	type AppCoreLibraryDuplicatesView,
	type AppCoreLibraryTreeView,
	type AppCoreListAuditEventsOptions,
	type AppCoreListConflictsOptions,
	type AppCoreListSyncPreviewsOptions,
	type AppCoreListWebAuthnCredentialsOptions,
	type AppCoreLookupNodesByUrlOptions,
	type AppCoreLookupNodesByUrlResponse,
	type AppCoreMergeDuplicatesInput,
	type AppCoreMergeDuplicatesResponse,
	type AppCoreMoveNodeInput,
	type AppCoreNativeResourceGrant,
	type AppCoreResolveConflictInput,
	type AppCoreRestoreNodeInput,
	type AppCoreSearchBookmarksOptions,
	type AppCoreSearchBookmarksResponse,
	type AppCoreSimulateSyncProfileInput,
	type AppCoreSimulateSyncProfileView,
	type AppCoreStepUpTokenOptions,
	type AppCoreSyncConflictView,
	type AppCoreSyncPreviewHistoryItemView,
	type AppCoreTotpDisableResponse,
	type AppCoreTotpRecoveryCodesResponse,
	type AppCoreTotpSetupFinishInput,
	type AppCoreTotpSetupFinishResponse,
	type AppCoreTotpSetupStartInput,
	type AppCoreTotpSetupStartResponse,
	type AppCoreTotpStatusView,
	type AppCoreTotpStepUpResponse,
	type AppCoreTotpVerifyInput,
	type AppCoreUpdateLibraryInput,
	type AppCoreUpdateNodeInput,
	type AppCoreUpdateSyncProfileInput,
	type AppCoreUpdateSyncProfileRuleInput,
	type AppCoreVaultConfigView,
	type AppCoreVaultLibrarySummaryView,
	type AppCoreVaultLockedView,
	type AppCoreVaultUnlockFinishInput,
	type AppCoreVaultUnlockSessionView,
	type AppCoreVaultUnlockStartInput,
	type AppCoreVaultUnlockStartResponse,
	type AppCoreWebAuthnCredentialDeletedView,
	type AppCoreWebAuthnCredentialView,
	type AppCoreWebAuthnRegisterFinishInput,
	type AppCoreWebAuthnRegisterStartInput,
	type AppCoreWebAuthnRegisterStartResponse,
	type AppCoreWebAuthnStepUpFinishInput,
	type AppCoreWebAuthnStepUpStartInput,
	type AppCoreWebAuthnStepUpStartResponse,
	type AppCoreWebAuthnStepUpView,
	type NormalLibrary,
	type SpokeDetailView,
	STEP_UP_TOKEN_HEADER,
	type SyncPeerWithSpokeView,
	type SyncProfileDetailView,
} from "./contract";
import {
	apiAuditEventsPath,
	apiConflictsPath,
	apiNodeLookupPath,
	apiRoutes,
	apiSearchPath,
	apiSyncPreviewsPath,
	apiVaultConfigPath,
	apiWebAuthnCredentialsPath,
	vaultLibraryRoutes,
} from "./routes";

export interface AppCoreApiErrorPayload {
	code: string;
	message: string;
	source: string | null;
}

export class AppCoreApiError extends Error {
	public readonly code: string;
	public readonly source: string | null;
	public readonly status: number;

	public constructor(payload: AppCoreApiErrorPayload, status: number) {
		super(payload.message);
		this.name = "AppCoreApiError";
		this.code = payload.code;
		this.source = payload.source;
		this.status = status;
	}
}

type LoadInstallation = () => Promise<
	import("../installation").ClientInstallation
>;
export interface AppCoreApiClientOptions {
	vaultContext: () => string;
	loadInstallation?: LoadInstallation;
	httpService: HttpService;
	apiBaseUrl: string;
	oidcSource: string;
}

class LibraryClient<L extends Library> implements LibraryOperations<L> {
	constructor(
		private readonly send: <T>(path: string, init: RequestInit) => Promise<T>,
		private readonly routes: typeof vaultLibraryRoutes,
	) {}
	updateLibrary(libraryId: string, input: AppCoreUpdateLibraryInput) {
		return this.send<L>(this.routes.library({ libraryId }), {
			method: "PATCH",
			body: JSON.stringify(input),
		});
	}
	deleteLibrary(libraryId: string) {
		return this.send<AppCoreDeletedView>(this.routes.library({ libraryId }), {
			method: "DELETE",
		});
	}
	listLibraryDuplicates(libraryId: string) {
		return this.send<AppCoreLibraryDuplicatesView>(
			this.routes.libraryDuplicates({ libraryId }),
			{ method: "GET" },
		);
	}
	mergeLibraryDuplicates(
		libraryId: string,
		input: AppCoreMergeDuplicatesInput,
	) {
		return this.send<AppCoreMergeDuplicatesResponse>(
			this.routes.libraryDuplicatesMerge({ libraryId }),
			{ method: "POST", body: JSON.stringify(input) },
		);
	}
	getLibraryTree(libraryId: string) {
		return this.send<AppCoreLibraryTreeView<L>>(
			this.routes.libraryTree({ libraryId }),
			{
				method: "GET",
			},
		);
	}
	getNode(nodeId: string) {
		return this.send<AppCoreBookmarkNodeDetailView<L>>(
			this.routes.node({ nodeId }),
			{
				method: "GET",
			},
		);
	}
	createNode(options: { libraryId: string; input: AppCoreCreateNodeInput }) {
		return this.send<AppCoreBookmarkNodeView>(
			this.routes.libraryNodes({ libraryId: options.libraryId }),
			{
				method: "POST",
				body: JSON.stringify(options.input),
			},
		);
	}
	batchCreateNodes(options: {
		libraryId: string;
		input: AppCoreBatchCreateNodesInput;
	}) {
		return this.send<AppCoreBatchCreateNodesResponse>(
			this.routes.libraryNodesBatchCreate({ libraryId: options.libraryId }),
			{
				method: "POST",
				body: JSON.stringify(options.input),
			},
		);
	}
	updateNode(options: { nodeId: string; input: AppCoreUpdateNodeInput }) {
		return this.send<AppCoreBookmarkNodeView>(
			this.routes.node({ nodeId: options.nodeId }),
			{
				method: "PATCH",
				body: JSON.stringify(options.input),
			},
		);
	}
	updateNodeMeta(options: { nodeId: string; input: BookmarkMetadataPatch }) {
		return this.send<AppCoreBookmarkNodeView>(
			this.routes.nodeMeta({ nodeId: options.nodeId }),
			{
				method: "PATCH",
				body: JSON.stringify(options.input),
			},
		);
	}
	moveNode(options: { nodeId: string; input: AppCoreMoveNodeInput }) {
		return this.send<AppCoreBookmarkNodeView>(
			this.routes.nodeMove({ nodeId: options.nodeId }),
			{
				method: "POST",
				body: JSON.stringify(options.input),
			},
		);
	}
	deleteNode(options: { nodeId: string; input?: { recursive?: boolean } }) {
		return this.send<AppCoreBookmarkNodeView>(
			this.routes.nodeDelete({ nodeId: options.nodeId }),
			{
				method: "POST",
				body: JSON.stringify(options.input ?? {}),
			},
		);
	}
	restoreNode(nodeId: string, input?: AppCoreRestoreNodeInput) {
		return this.send<AppCoreBookmarkNodeView>(
			this.routes.nodeRestore({ nodeId }),
			{
				method: "POST",
				body: JSON.stringify({ recursive: input?.recursive ?? false }),
			},
		);
	}
	batchNodes(input: AppCoreBatchNodesInput) {
		return this.send<AppCoreBatchNodesResponse>(this.routes.nodesBatch, {
			method: "POST",
			body: JSON.stringify(input),
		});
	}
}
export class AppCoreApiClient
	extends LibraryClient<NormalLibrary>
	implements AppCoreApi
{
	readonly vaultLibraries = new LibraryClient<VaultLibrary>(
		(path, init) => this.request(path, init, { includeVault: true }),
		vaultLibraryRoutes,
	);

	public readonly syncPlans: AmagiSyncApiClient;

	private readonly httpService: HttpService;
	private readonly apiBaseUrl: string;
	private readonly oidcSource: string;
	private readonly vaultContext: () => string;

	constructor(options: AppCoreApiClientOptions) {
		super((path, init) => this.request(path, init), apiRoutes);
		this.httpService = options.httpService;
		this.vaultContext = options.vaultContext;
		this.apiBaseUrl = options.apiBaseUrl.trim();
		this.oidcSource = options.oidcSource.trim();
		const error = apiBaseUrlError(this.apiBaseUrl);
		if (error) throw new Error(error);
		if (!this.oidcSource)
			throw new Error("Select an auth source before continuing.");
		this.syncPlans = new AmagiSyncApiClient({
			loadInstallation: options.loadInstallation,
			baseUrl: this.apiBaseUrl,
			oidcSource: this.oidcSource,
			httpService: this.httpService,
		});
	}
	decodeBookmarks(input: {
		format: import("./contract").AppCoreExternalImportFormat;
		content: string;
	}) {
		return this.request<{
			nodes: import("../sync/peer-tree").BookmarkTransferNode[];
			warnings: string[];
		}>(apiRoutes.bookmarkFormatsDecode, {
			method: "POST",
			body: JSON.stringify(input),
		});
	}
	listLibraries() {
		return this.request<NormalLibrary[]>(apiRoutes.libraries, {
			method: "GET",
		});
	}
	createLibrary(input: AppCoreCreateLibraryInput) {
		return this.request<AppCoreLibraryTreeView<NormalLibrary>>(
			apiRoutes.libraries,
			{
				method: "POST",
				body: JSON.stringify(input),
			},
		);
	}
	enrichNode(nodeId: string, input?: AppCoreEnrichNodeInput) {
		return this.request<AppCoreEnrichNodeResponse>(
			apiRoutes.nodeEnrich({ nodeId }),
			{ method: "POST", body: JSON.stringify(input ?? {}) },
		);
	}
	issueResourceGrant(options?: { signal?: AbortSignal }) {
		return this.request<AppCoreNativeResourceGrant>(
			apiRoutes.authResourceGrants,
			{
				method: "POST",
				body: JSON.stringify({}),
				signal: options?.signal,
			},
		);
	}
	searchBookmarks(options?: AppCoreSearchBookmarksOptions) {
		return this.request<AppCoreSearchBookmarksResponse>(
			apiSearchPath(options),
			{ method: "GET" },
			options,
		);
	}
	lookupNodesByUrl(options: AppCoreLookupNodesByUrlOptions) {
		return this.request<AppCoreLookupNodesByUrlResponse>(
			apiNodeLookupPath(options),
			{ method: "GET" },
			options,
		);
	}
	listWebAuthnCredentials(options?: AppCoreListWebAuthnCredentialsOptions) {
		return this.request<AppCoreWebAuthnCredentialView[]>(
			apiWebAuthnCredentialsPath(options),
			{ method: "GET" },
		);
	}
	startWebAuthnStepUp(input?: AppCoreWebAuthnStepUpStartInput) {
		return this.request<AppCoreWebAuthnStepUpStartResponse>(
			apiRoutes.authWebauthnStepUpStart,
			{ method: "POST", body: JSON.stringify(input ?? {}) },
		);
	}
	finishWebAuthnStepUp(input: AppCoreWebAuthnStepUpFinishInput) {
		return this.request<AppCoreWebAuthnStepUpView>(
			apiRoutes.authWebauthnStepUpFinish,
			{ method: "POST", body: JSON.stringify(input) },
		);
	}
	startWebAuthnRegistration(input: AppCoreWebAuthnRegisterStartInput) {
		return this.request<AppCoreWebAuthnRegisterStartResponse>(
			apiRoutes.authWebauthnRegisterStart,
			{ method: "POST", body: JSON.stringify(input) },
		);
	}
	finishWebAuthnRegistration(input: AppCoreWebAuthnRegisterFinishInput) {
		return this.request<AppCoreWebAuthnCredentialView>(
			apiRoutes.authWebauthnRegisterFinish,
			{ method: "POST", body: JSON.stringify(input) },
		);
	}
	deleteWebAuthnCredential(
		credentialId: string,
		options: AppCoreDeleteWebAuthnCredentialOptions,
	) {
		return this.request<AppCoreWebAuthnCredentialDeletedView>(
			apiRoutes.authWebauthnCredential({ credentialId }),
			{
				method: "DELETE",
				headers: { [STEP_UP_TOKEN_HEADER]: options.stepUpToken },
			},
		);
	}
	getTotpStatus() {
		return this.request<AppCoreTotpStatusView>(apiRoutes.authTotpStatus, {
			method: "GET",
		});
	}
	startTotpSetup(input?: AppCoreTotpSetupStartInput) {
		return this.request<AppCoreTotpSetupStartResponse>(
			apiRoutes.authTotpSetupStart,
			{ method: "POST", body: JSON.stringify(input ?? {}) },
		);
	}
	finishTotpSetup(input: AppCoreTotpSetupFinishInput) {
		return this.request<AppCoreTotpSetupFinishResponse>(
			apiRoutes.authTotpSetupFinish,
			{ method: "POST", body: JSON.stringify(input) },
		);
	}
	totpStepUp(input: AppCoreTotpVerifyInput) {
		return this.request<AppCoreTotpStepUpResponse>(apiRoutes.authTotpStepUp, {
			method: "POST",
			body: JSON.stringify(input),
		});
	}
	regenerateTotpRecoveryCodes(options: AppCoreStepUpTokenOptions) {
		return this.request<AppCoreTotpRecoveryCodesResponse>(
			apiRoutes.authTotpRecoveryCodesRegenerate,
			{
				method: "POST",
				headers: { [STEP_UP_TOKEN_HEADER]: options.stepUpToken },
				body: JSON.stringify({}),
			},
		);
	}
	disableTotp(options: AppCoreStepUpTokenOptions) {
		return this.request<AppCoreTotpDisableResponse>(apiRoutes.authTotp, {
			method: "DELETE",
			headers: { [STEP_UP_TOKEN_HEADER]: options.stepUpToken },
		});
	}
	getVaultConfig(options?: AppCoreGetVaultConfigOptions) {
		return this.request<AppCoreVaultConfigView>(apiVaultConfigPath(options), {
			method: "GET",
		});
	}
	listVaultLibraries() {
		return this.request<AppCoreVaultLibrarySummaryView[]>(
			apiRoutes.vaultLibraries,
			{ method: "GET" },
			{ includeVault: true },
		);
	}
	createVaultLibrary(input: AppCoreCreateVaultLibraryInput) {
		return this.request<AppCoreVaultLibrarySummaryView>(
			apiRoutes.vaultLibraries,
			{
				method: "POST",
				body: JSON.stringify(input),
			},
		);
	}
	startVaultUnlock(libraryId: string, input?: AppCoreVaultUnlockStartInput) {
		return this.request<AppCoreVaultUnlockStartResponse>(
			apiRoutes.vaultLibraryUnlockStart({ libraryId }),
			{ method: "POST", body: JSON.stringify(input ?? {}) },
		);
	}
	finishVaultUnlock(options: {
		libraryId: string;
		input: AppCoreVaultUnlockFinishInput;
	}) {
		return this.request<AppCoreVaultUnlockSessionView>(
			apiRoutes.vaultLibraryUnlockFinish({ libraryId: options.libraryId }),
			{ method: "POST", body: JSON.stringify(options.input) },
			{ includeVault: true },
		);
	}
	unlockVaultWithTotp(options: {
		libraryId: string;
		input: AppCoreTotpVerifyInput;
	}) {
		return this.request<AppCoreVaultUnlockSessionView>(
			apiRoutes.vaultLibraryUnlockTotp({ libraryId: options.libraryId }),
			{ method: "POST", body: JSON.stringify(options.input) },
			{ includeVault: true },
		);
	}
	lockVaultLibrary(libraryId: string) {
		return this.request<AppCoreVaultLockedView>(
			apiRoutes.vaultLibraryLock({ libraryId }),
			{ method: "POST", body: JSON.stringify({}) },
		);
	}
	listSpokes() {
		return this.request<SpokeDetailView[]>(apiRoutes.spokes, {
			method: "GET",
		});
	}
	createPeer(input: import("../sync-peer").CreatePeerInput) {
		return this.request<import("../sync-peer").SyncPeerView>(
			apiRoutes.syncPeers,
			{ method: "POST", body: JSON.stringify(input) },
		);
	}
	updatePeer(options: {
		peerId: string;
		input: import("./contract").PeerUpdate;
	}) {
		return this.request<void>(apiRoutes.syncPeer(options), {
			method: "PATCH",
			body: JSON.stringify(options.input),
		});
	}
	listSyncPeers() {
		return this.request<SyncPeerWithSpokeView[]>(apiRoutes.syncPeers, {
			method: "GET",
		});
	}
	listConflicts(options?: AppCoreListConflictsOptions) {
		return this.request<AppCoreSyncConflictView[]>(apiConflictsPath(options), {
			method: "GET",
		});
	}
	resolveConflict(options: {
		conflictId: string;
		input: AppCoreResolveConflictInput;
	}) {
		return this.request<AppCoreSyncConflictView>(
			apiRoutes.conflictResolve({ conflictId: options.conflictId }),
			{
				method: "POST",
				body: JSON.stringify(options.input),
			},
		);
	}
	listSyncPreviews(options?: AppCoreListSyncPreviewsOptions) {
		return this.request<AppCoreSyncPreviewHistoryItemView[]>(
			apiSyncPreviewsPath(options),
			{ method: "GET" },
		);
	}
	listAuditEvents(options?: AppCoreListAuditEventsOptions) {
		return this.request<AppCoreAuditEventView[]>(apiAuditEventsPath(options), {
			method: "GET",
		});
	}
	listSyncProfiles() {
		return this.request<SyncProfileDetailView[]>(apiRoutes.syncProfiles, {
			method: "GET",
		});
	}
	createSyncProfile(input: AppCoreCreateSyncProfileInput) {
		return this.request<SyncProfileDetailView>(apiRoutes.syncProfiles, {
			method: "POST",
			body: JSON.stringify(input),
		});
	}
	updateSyncProfile(options: {
		profileId: string;
		input: AppCoreUpdateSyncProfileInput;
	}) {
		return this.request<SyncProfileDetailView>(
			apiRoutes.syncProfile({ profileId: options.profileId }),
			{
				method: "PATCH",
				body: JSON.stringify(options.input),
			},
		);
	}
	deleteSyncProfile(profileId: string) {
		return this.request<AppCoreDeletedView>(
			apiRoutes.syncProfile({ profileId }),
			{
				method: "DELETE",
			},
		);
	}
	simulateSyncProfile(
		profileId: string,
		input: AppCoreSimulateSyncProfileInput,
	) {
		return this.request<AppCoreSimulateSyncProfileView>(
			apiRoutes.syncProfileSimulate({ profileId }),
			{ method: "POST", body: JSON.stringify(input) },
		);
	}
	createSyncProfileTarget(options: {
		profileId: string;
		input: AppCoreCreateSyncProfileTargetInput;
	}) {
		return this.request<SyncProfileDetailView>(
			apiRoutes.syncProfileTargets({ profileId: options.profileId }),
			{
				method: "POST",
				body: JSON.stringify(options.input),
			},
		);
	}
	deleteSyncProfileTarget(options: { profileId: string; targetId: string }) {
		return this.request<SyncProfileDetailView>(
			apiRoutes.syncProfileTarget({
				profileId: options.profileId,
				targetId: options.targetId,
			}),
			{ method: "DELETE" },
		);
	}
	createSyncProfileRule(options: {
		profileId: string;
		input: AppCoreCreateSyncProfileRuleInput;
	}) {
		return this.request<SyncProfileDetailView>(
			apiRoutes.syncProfileRules({ profileId: options.profileId }),
			{
				method: "POST",
				body: JSON.stringify({
					...options.input,
					options: options.input.options ?? {},
				}),
			},
		);
	}
	updateSyncProfileRule(options: {
		profileId: string;
		ruleId: string;
		input: AppCoreUpdateSyncProfileRuleInput;
	}) {
		return this.request<SyncProfileDetailView>(
			apiRoutes.syncProfileRule({
				profileId: options.profileId,
				ruleId: options.ruleId,
			}),
			{
				method: "PATCH",
				body: JSON.stringify(options.input),
			},
		);
	}
	deleteSyncProfileRule(options: { profileId: string; ruleId: string }) {
		return this.request<SyncProfileDetailView>(
			apiRoutes.syncProfileRule({
				profileId: options.profileId,
				ruleId: options.ruleId,
			}),
			{ method: "DELETE" },
		);
	}

	private async request<T>(
		path: string,
		init: RequestInit,
		access?: { includeVault?: boolean | undefined },
	): Promise<T> {
		const response = await this.httpService.request({
			url: path,
			apiBaseUrl: this.apiBaseUrl,
			...init,
			headers: {
				accept: "application/json",
				"x-amagi-oidc-source": this.oidcSource,
				...(access?.includeVault
					? { "x-amagi-vault-context": this.vaultContext() }
					: {}),
				...(init.method === "GET"
					? {}
					: { "content-type": "application/json" }),
				...(init.headers ?? {}),
			},
		});

		if (response.status === 204) return undefined as T;
		if (response.ok) {
			const result: unknown = await response.json();
			if (result === null)
				throw new Error(`API returned an empty body for ${path}`);
			return result as T;
		}
		const text = await response.text();
		let payload: unknown;
		try {
			payload = JSON.parse(text);
		} catch {
			// A reverse proxy may return a plain-text error.
		}
		if (
			payload &&
			typeof payload === "object" &&
			"code" in payload &&
			typeof payload.code === "string" &&
			"message" in payload &&
			typeof payload.message === "string"
		) {
			throw new AppCoreApiError(
				{
					code: payload.code,
					message: payload.message,
					source:
						"source" in payload && typeof payload.source === "string"
							? payload.source
							: null,
				},
				response.status,
			);
		}
		throw new AppCoreApiError(
			{
				code: "http_error",
				message: text || `${response.status} ${response.statusText}`,
				source: null,
			},
			response.status,
		);
	}
}

export function createAppCoreApiClientFactory({
	httpService,
	vaultContext,
	loadInstallation,
}: {
	httpService: HttpService;
	vaultContext: () => string;
	loadInstallation?: LoadInstallation;
}): AppCoreApiClientFactory {
	return ({ apiBaseUrl, selectedAuthSource, hasAuthorization }) =>
		selectedAuthSource?.trim() && hasAuthorization
			? new AppCoreApiClient({
					vaultContext,
					loadInstallation,
					httpService,
					apiBaseUrl,
					oidcSource: selectedAuthSource,
				})
			: null;
}
