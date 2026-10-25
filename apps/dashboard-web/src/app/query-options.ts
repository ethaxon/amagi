import type {
	AppCoreApi,
	AppCoreLibraryTreeView,
	AppCoreLibraryView,
	SyncProfileDetailView,
} from "@ethaxon/amagi-app-core/api-client";
import type { QueryOptions } from "@tanstack/solid-query";

type LibrariesClient = Pick<AppCoreApi, "listLibraries">;
type LibraryTreeClient = Pick<AppCoreApi, "getLibraryTree">;
type SyncProfilesClient = Pick<AppCoreApi, "listSyncProfiles">;

export const dashboardQueryKeys = {
	libraries: ["dashboard", "libraries"] as const,
	libraryTree: (libraryId: string) =>
		["dashboard", "libraries", libraryId, "tree"] as const,
	syncProfiles: ["dashboard", "sync-profiles"] as const,
};

export function dashboardLibrariesQueryOptions(
	client: LibrariesClient,
): QueryOptions<
	AppCoreLibraryView[],
	Error,
	AppCoreLibraryView[],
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
): QueryOptions<
	AppCoreLibraryTreeView,
	Error,
	AppCoreLibraryTreeView,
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
): QueryOptions<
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
