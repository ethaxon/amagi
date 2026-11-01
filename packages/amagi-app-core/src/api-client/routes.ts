import type {
	AppCoreGetVaultConfigOptions,
	AppCoreListAuditEventsOptions,
	AppCoreListConflictsOptions,
	AppCoreListSyncPreviewsOptions,
	AppCoreListWebAuthnCredentialsOptions,
	AppCoreLookupNodesByUrlOptions,
	AppCoreSearchBookmarksOptions,
} from "./contract";

function libraryRoutes(base: string) {
	return {
		library: ({ libraryId }: { libraryId: string }) =>
			`${base}/libraries/${encodeURIComponent(libraryId)}`,
		libraryDuplicates: ({ libraryId }: { libraryId: string }) =>
			`${base}/libraries/${encodeURIComponent(libraryId)}/duplicates`,
		libraryDuplicatesMerge: ({ libraryId }: { libraryId: string }) =>
			`${base}/libraries/${encodeURIComponent(libraryId)}/duplicates/merge`,
		libraryNodes: ({ libraryId }: { libraryId: string }) =>
			`${base}/libraries/${encodeURIComponent(libraryId)}/nodes`,
		libraryNodesBatchCreate: ({ libraryId }: { libraryId: string }) =>
			`${base}/libraries/${encodeURIComponent(libraryId)}/nodes/batch-create`,
		libraryTree: ({ libraryId }: { libraryId: string }) =>
			`${base}/libraries/${encodeURIComponent(libraryId)}/tree`,
		node: ({ nodeId }: { nodeId: string }) =>
			`${base}/nodes/${encodeURIComponent(nodeId)}`,
		nodeDelete: ({ nodeId }: { nodeId: string }) =>
			`${base}/nodes/${encodeURIComponent(nodeId)}/delete`,
		nodeMeta: ({ nodeId }: { nodeId: string }) =>
			`${base}/nodes/${encodeURIComponent(nodeId)}/meta`,
		nodeMove: ({ nodeId }: { nodeId: string }) =>
			`${base}/nodes/${encodeURIComponent(nodeId)}/move`,
		nodeRestore: ({ nodeId }: { nodeId: string }) =>
			`${base}/nodes/${encodeURIComponent(nodeId)}/restore`,
		nodesBatch: `${base}/nodes/batch`,
	};
}
export const vaultLibraryRoutes = libraryRoutes("/api/v1/vault");
export const apiRoutes = {
	...libraryRoutes("/api/v1"),

	authResourceGrants: "/api/v1/auth/resource-grants",
	authTotp: "/api/v1/auth/totp",
	authTotpRecoveryCodesRegenerate:
		"/api/v1/auth/totp/recovery-codes/regenerate",
	authTotpSetupFinish: "/api/v1/auth/totp/setup/finish",
	authTotpSetupStart: "/api/v1/auth/totp/setup/start",
	authTotpStatus: "/api/v1/auth/totp/status",
	authTotpStepUp: "/api/v1/auth/totp/step-up",
	authWebauthnCredential: ({ credentialId }: { credentialId: string }) =>
		`/api/v1/auth/webauthn/credentials/${encodeURIComponent(credentialId)}`,
	authWebauthnRegisterFinish: "/api/v1/auth/webauthn/register/finish",
	authWebauthnRegisterStart: "/api/v1/auth/webauthn/register/start",
	authWebauthnStepUpFinish: "/api/v1/auth/webauthn/step-up/finish",
	authWebauthnStepUpStart: "/api/v1/auth/webauthn/step-up/start",
	syncPeer: ({ peerId }: { peerId: string }) =>
		`/api/v1/sync-peers/${encodeURIComponent(peerId)}`,
	syncPeers: "/api/v1/sync-peers",
	bookmarkFormatsDecode: "/api/v1/bookmark-formats/decode",
	conflictResolve: ({ conflictId }: { conflictId: string }) =>
		`/api/v1/conflicts/${encodeURIComponent(conflictId)}/resolve`,
	spokes: "/api/v1/spokes",
	libraries: "/api/v1/libraries",
	nodeEnrich: ({ nodeId }: { nodeId: string }) =>
		`/api/v1/nodes/${encodeURIComponent(nodeId)}/enrich`,
	syncProfile: ({ profileId }: { profileId: string }) =>
		`/api/v1/sync-profiles/${encodeURIComponent(profileId)}`,
	syncProfileRule: ({
		profileId,
		ruleId,
	}: {
		profileId: string;
		ruleId: string;
	}) =>
		`/api/v1/sync-profiles/${encodeURIComponent(profileId)}/rules/${encodeURIComponent(ruleId)}`,
	syncProfileRules: ({ profileId }: { profileId: string }) =>
		`/api/v1/sync-profiles/${encodeURIComponent(profileId)}/rules`,
	syncProfileSimulate: ({ profileId }: { profileId: string }) =>
		`/api/v1/sync-profiles/${encodeURIComponent(profileId)}/simulate`,
	syncProfileTarget: ({
		profileId,
		targetId,
	}: {
		profileId: string;
		targetId: string;
	}) =>
		`/api/v1/sync-profiles/${encodeURIComponent(profileId)}/targets/${encodeURIComponent(targetId)}`,
	syncProfileTargets: ({ profileId }: { profileId: string }) =>
		`/api/v1/sync-profiles/${encodeURIComponent(profileId)}/targets`,
	syncProfiles: "/api/v1/sync-profiles",
	vaultLibraries: "/api/v1/vault/libraries",
	vaultLibraryLock: ({ libraryId }: { libraryId: string }) =>
		`/api/v1/vault/libraries/${encodeURIComponent(libraryId)}/lock`,
	vaultLibraryUnlockFinish: ({ libraryId }: { libraryId: string }) =>
		`/api/v1/vault/libraries/${encodeURIComponent(libraryId)}/unlock/finish`,
	vaultLibraryUnlockStart: ({ libraryId }: { libraryId: string }) =>
		`/api/v1/vault/libraries/${encodeURIComponent(libraryId)}/unlock/start`,
	vaultLibraryUnlockTotp: ({ libraryId }: { libraryId: string }) =>
		`/api/v1/vault/libraries/${encodeURIComponent(libraryId)}/unlock/totp`,
} as const;

/** Shared by both hosts. Authorizes via Bearer header or locally attenuated `resource_token` query capability. */
export function apiAssetPath(assetId: string): string {
	return `/api/v1/assets/${encodeURIComponent(assetId)}`;
}

export function apiConflictsPath(
	options: AppCoreListConflictsOptions = {},
): string {
	const query = new URLSearchParams();
	if (options.state) {
		query.set("state", options.state);
	}
	if (options.libraryId) {
		query.set("libraryId", options.libraryId);
	}
	if (options.peerId) {
		query.set("peerId", options.peerId);
	}
	const search = query.toString();
	return `/api/v1/conflicts${search ? `?${search}` : ""}`;
}

export function apiSyncPreviewsPath(
	options: AppCoreListSyncPreviewsOptions = {},
): string {
	const query = new URLSearchParams();
	if (options.bindingId) query.set("bindingId", options.bindingId);
	if (options.libraryId) {
		query.set("libraryId", options.libraryId);
	}
	if (options.peerId) {
		query.set("peerId", options.peerId);
	}
	if (options.limit !== undefined) {
		query.set("limit", String(options.limit));
	}
	const search = query.toString();
	return `/api/v1/sync-previews${search ? `?${search}` : ""}`;
}

export function apiSearchPath(
	options: AppCoreSearchBookmarksOptions = {},
): string {
	const query = new URLSearchParams();
	if (options.q) {
		query.set("q", options.q);
	}
	if (options.libraryId) {
		query.set("libraryId", options.libraryId);
	}
	if (options.tags && options.tags.length > 0) {
		query.set("tags", options.tags.join(","));
	}
	if (options.starred !== undefined) {
		query.set("starred", String(options.starred));
	}
	if (options.includeVault !== undefined) {
		query.set("includeVault", String(options.includeVault));
	}
	if (options.limit !== undefined) {
		query.set("limit", String(options.limit));
	}
	if (options.cursor) {
		query.set("cursor", options.cursor);
	}
	const search = query.toString();
	return `/api/v1/search${search ? `?${search}` : ""}`;
}

export function apiNodeLookupPath(
	options: AppCoreLookupNodesByUrlOptions,
): string {
	const query = new URLSearchParams({ url: options.url });
	if (options.libraryId) {
		query.set("libraryId", options.libraryId);
	}
	if (options.includeVault !== undefined) {
		query.set("includeVault", String(options.includeVault));
	}
	return `/api/v1/nodes/lookup?${query.toString()}`;
}

export function apiAuditEventsPath(
	options: AppCoreListAuditEventsOptions = {},
): string {
	const query = new URLSearchParams();
	if (options.eventType) {
		query.set("eventType", options.eventType);
	}
	if (options.libraryId) {
		query.set("libraryId", options.libraryId);
	}
	if (options.peerId) {
		query.set("peerId", options.peerId);
	}
	if (options.limit !== undefined) {
		query.set("limit", String(options.limit));
	}
	const search = query.toString();
	return `/api/v1/audit-events${search ? `?${search}` : ""}`;
}

export function apiWebAuthnCredentialsPath(
	options: AppCoreListWebAuthnCredentialsOptions = {},
): string {
	const origin = options.origin?.trim();
	if (!origin) {
		return "/api/v1/auth/webauthn/credentials";
	}
	const query = new URLSearchParams({ origin });
	return `/api/v1/auth/webauthn/credentials?${query.toString()}`;
}

export function apiVaultConfigPath(
	options: AppCoreGetVaultConfigOptions = {},
): string {
	const origin = options.origin?.trim();
	if (!origin) {
		return "/api/v1/vault/config";
	}
	const query = new URLSearchParams({ origin });
	return `/api/v1/vault/config?${query.toString()}`;
}
