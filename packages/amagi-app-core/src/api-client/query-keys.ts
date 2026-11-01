import type {
	AppCoreApi,
	AppCoreListAuditEventsOptions,
	AppCoreListConflictsOptions,
	AppCoreListSyncPreviewsOptions,
	AppCoreSearchBookmarksOptions,
} from "./contract";
/** Who is asked, and as whom; lists read for it are cached under both. */
export interface ListConnection {
	client: AppCoreApi | null;
	apiBaseUrl: string;
	selectedAuthSource: string | null;
}

export function apiLibrariesQueryKey(options: {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
}) {
	return [
		"app-core",
		"api",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"libraries",
	] as const;
}

export function apiSyncProfilesQueryKey(options: {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
}) {
	return [
		"app-core",
		"api",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"sync-profiles",
	] as const;
}

export function apiLibraryTreeQueryKey(
	options: {
		apiBaseUrl: string;
		selectedAuthSource: string | null;
	},
	libraryId: string,
) {
	return [...apiLibrariesQueryKey(options), "tree", libraryId] as const;
}

/**
 * Extends the libraries key, so whatever re-reads the libraries re-runs searches
 * too. Without a filter, the prefix that invalidates every search.
 */
export function apiSearchQueryKey(
	options: {
		apiBaseUrl: string;
		selectedAuthSource: string | null;
	},
	filter?: AppCoreSearchBookmarksOptions,
) {
	return [
		...apiLibrariesQueryKey(options),
		"search",
		...(filter ? [filter] : []),
	] as const;
}

/** Extends the libraries key, so whatever re-reads the libraries looks again too. */
export function apiLibraryDuplicatesQueryKey(
	options: {
		apiBaseUrl: string;
		selectedAuthSource: string | null;
	},
	libraryId: string,
) {
	return [...apiLibrariesQueryKey(options), "duplicates", libraryId] as const;
}

/** Extends the libraries key, so whatever re-reads the libraries looks again too. */
export function apiNodeLookupQueryKey(
	options: {
		apiBaseUrl: string;
		selectedAuthSource: string | null;
	},
	url: string,
) {
	return [...apiLibrariesQueryKey(options), "lookup", url] as const;
}

export function apiSpokesQueryKey(options: {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
}) {
	return [
		"app-core",
		"api",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"spokes",
	] as const;
}

export function apiSyncPeersQueryKey(options: {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
}) {
	return [
		"app-core",
		"api",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"sync-peers",
	] as const;
}

/** Without a filter, the prefix that invalidates every conflict list. */
export function apiConflictsQueryKey(
	options: {
		apiBaseUrl: string;
		selectedAuthSource: string | null;
	},
	filter?: AppCoreListConflictsOptions,
) {
	return [
		"app-core",
		"api",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"conflicts",
		...(filter ? [filter] : []),
	] as const;
}

/** Without a filter, the prefix that invalidates every preview list. */
export function apiSyncPreviewsQueryKey(
	options: {
		apiBaseUrl: string;
		selectedAuthSource: string | null;
	},
	filter?: AppCoreListSyncPreviewsOptions,
) {
	return [
		"app-core",
		"api",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"sync-previews",
		...(filter ? [filter] : []),
	] as const;
}

/** Without a filter, the prefix that invalidates every audit event list. */
export function apiAuditEventsQueryKey(
	options: {
		apiBaseUrl: string;
		selectedAuthSource: string | null;
	},
	filter?: AppCoreListAuditEventsOptions,
) {
	return [
		"app-core",
		"api",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"audit-events",
		...(filter ? [filter] : []),
	] as const;
}

export function apiWebAuthnCredentialsQueryKey(options: {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
}) {
	return [
		"app-core",
		"api",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"webauthn-credentials",
	] as const;
}

export function apiTotpStatusQueryKey(options: {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
}) {
	return [
		"app-core",
		"api",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"totp-status",
	] as const;
}

export function apiVaultConfigQueryKey(options: {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
}) {
	return [
		"app-core",
		"api",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"vault-config",
	] as const;
}

export function apiVaultLibrariesQueryKey(options: {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
}) {
	return [
		"app-core",
		"api",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"vault-libraries",
	] as const;
}

export function apiVaultTreeQueryKey(
	connection: Parameters<typeof apiVaultLibrariesQueryKey>[0],
	libraryId: string,
	unlockSessionId?: string,
) {
	return [
		...apiVaultLibrariesQueryKey(connection),
		"tree",
		libraryId,
		...(unlockSessionId ? [unlockSessionId] : []),
	] as const;
}
