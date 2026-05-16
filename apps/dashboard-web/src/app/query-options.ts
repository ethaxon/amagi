import type { UseQueryOptions } from "@tanstack/react-query";

import type {
	createDashboardApiClient,
	LibraryTreeView,
	LibraryView,
	SyncProfileDetailView,
} from "../api";

type DashboardApiClient = ReturnType<typeof createDashboardApiClient>;
type LibrariesClient = Pick<DashboardApiClient, "listLibraries">;
type LibraryTreeClient = Pick<DashboardApiClient, "getLibraryTree">;
type SyncProfilesClient = Pick<DashboardApiClient, "listSyncProfiles">;

export const dashboardQueryKeys = {
	libraries: ["dashboard", "libraries"] as const,
	libraryTree: (libraryId: string) =>
		["dashboard", "libraries", libraryId, "tree"] as const,
	syncProfiles: ["dashboard", "sync-profiles"] as const,
};

export function dashboardLibrariesQueryOptions(
	client: LibrariesClient,
): UseQueryOptions<
	LibraryView[],
	Error,
	LibraryView[],
	typeof dashboardQueryKeys.libraries
> {
	return {
		queryKey: dashboardQueryKeys.libraries,
		queryFn: () => client.listLibraries(),
	};
}

export function dashboardLibraryTreeQueryOptions(
	client: LibraryTreeClient,
	libraryId: string,
): UseQueryOptions<
	LibraryTreeView,
	Error,
	LibraryTreeView,
	ReturnType<typeof dashboardQueryKeys.libraryTree>
> {
	return {
		queryKey: dashboardQueryKeys.libraryTree(libraryId),
		queryFn: () => client.getLibraryTree(libraryId),
		enabled: libraryId.length > 0,
	};
}

export function dashboardSyncProfilesQueryOptions(
	client: SyncProfilesClient,
): UseQueryOptions<
	SyncProfileDetailView[],
	Error,
	SyncProfileDetailView[],
	typeof dashboardQueryKeys.syncProfiles
> {
	return {
		queryKey: dashboardQueryKeys.syncProfiles,
		queryFn: () => client.listSyncProfiles(),
	};
}
