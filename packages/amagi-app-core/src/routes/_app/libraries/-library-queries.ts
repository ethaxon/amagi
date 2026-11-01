import { useQuery, useQueryClient } from "@tanstack/solid-query";
import { createMemo } from "solid-js";
import type {
	AppCoreBookmarkNodeView,
	AppCoreLibraryTreeView,
	ListConnection,
	NormalLibrary,
} from "../../../api-client";
import {
	apiAuditEventsQueryKey,
	apiLibrariesQueryKey,
	apiLibraryTreeQueryKey,
	apiSearchQueryKey,
	apiVaultTreeQueryKey,
	isVaultUnlockRequired,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { BookmarkTree } from "./-tree-model";

/** Dialogs about a library as a whole; they open over any of its pages. */
export const LibraryDialog = {
	Duplicates: "duplicates",
	Settings: "settings",
} as const;
export type LibraryDialog = (typeof LibraryDialog)[keyof typeof LibraryDialog];

export function librariesQuery({ client, ...connection }: ListConnection) {
	return {
		queryKey: apiLibrariesQueryKey(connection),
		queryFn: async () => {
			if (!client) throw new Error("API client is unavailable");
			return client.listLibraries();
		},
	};
}

/** The normal libraries, most recently changed first. */
export function useLibraries(enabled: () => boolean = () => true) {
	const { apiClient, apiBaseUrl, selectedAuthSource } = useAppServices();
	const queryKey = createMemo(() =>
		apiLibrariesQueryKey({
			apiBaseUrl: apiBaseUrl(),
			selectedAuthSource: selectedAuthSource(),
		}),
	);
	const query = useQuery(() => {
		const client = apiClient();
		return {
			...librariesQuery({
				client,
				apiBaseUrl: apiBaseUrl(),
				selectedAuthSource: selectedAuthSource(),
			}),
			enabled: enabled() && client !== null,
		};
	});
	const libraries = createMemo((): NormalLibrary[] =>
		query.isSuccess
			? (query.data ?? []).filter((row) => row.kind === "normal")
			: [],
	);
	return { query, queryKey, libraries };
}

export interface VaultTreeAccess {
	unlockSessionId: string;
	onUnlockRequired: (libraryId: string) => void;
}

/**
 * The bookmarks of one library. Use it only with a library to show: a disabled
 * query never resolves, and its pending read would hold every update committed
 * alongside it.
 */
export function useLibraryTree(
	options: () => {
		libraryId: string;
		/**
		 * Keeps nothing of the library once it is off screen, and reports when the
		 * server asks for another unlock.
		 */
		vault?: VaultTreeAccess | undefined;
	},
) {
	const { apiClient, apiBaseUrl, selectedAuthSource } = useAppServices();
	const { libraries } = useLibraries(() => !options().vault);
	const query = useQuery(() => {
		const client = apiClient();
		const { libraryId, vault } = options();
		const connection = {
			apiBaseUrl: apiBaseUrl(),
			selectedAuthSource: selectedAuthSource(),
		};
		return {
			queryKey: vault
				? apiVaultTreeQueryKey(connection, libraryId, vault.unlockSessionId)
				: apiLibraryTreeQueryKey(connection, libraryId),
			queryFn: async () => {
				if (!client) throw new Error("API client is unavailable");
				try {
					const tree = await (vault
						? client.vaultLibraries
						: client
					).getLibraryTree(libraryId);
					// An unlocked vault belongs to its own page, which keeps no copy.
					if (
						tree.library.id !== libraryId ||
						tree.library.kind !== (vault ? "vault" : "normal")
					) {
						throw new Error("Unexpected library for this address.");
					}
					return tree;
				} catch (error) {
					if (isVaultUnlockRequired(error)) {
						vault?.onUnlockRequired(libraryId);
					}
					throw error;
				}
			},
			enabled: client !== null,
			...(vault
				? {
						gcTime: 0,
						retry: (failures: number, error: Error) =>
							failures < 3 && !isVaultUnlockRequired(error),
					}
				: {}),
		};
	});
	// Plain copies: the query store's proxies must not leak into event handlers.
	const tree = createMemo(() => {
		const inVault = options().vault !== undefined;
		const { libraryId } = options();
		if (!inVault && !libraries().some((library) => library.id === libraryId))
			return null;
		return query.isSuccess &&
			query.data &&
			query.data.library.id === libraryId &&
			query.data.library.kind === (inVault ? "vault" : "normal")
			? new BookmarkTree(
					query.data.nodes.map((node) => ({
						...node,
						meta: node.meta && {
							...node.meta,
							tags: [...node.meta.tags],
							// A cached icon would outlive the vault's lock.
							...(inVault ? { faviconAssetId: null } : {}),
						},
					})),
				)
			: null;
	});
	return { query, tree };
}

/** Re-reads what the app shows of a library after one of its bookmarks changed. */
export function useRefreshLibrary(vault?: () => VaultTreeAccess | undefined) {
	const queryClient = useQueryClient();
	const { apiBaseUrl, selectedAuthSource } = useAppServices();
	return async (
		libraryId: string,
		/** The one node a single delete or undo returned in full. */
		changed?: AppCoreBookmarkNodeView,
	) => {
		const connection = {
			apiBaseUrl: apiBaseUrl(),
			selectedAuthSource: selectedAuthSource(),
		};
		const queryKey = vault?.()
			? apiVaultTreeQueryKey(connection, libraryId, vault()?.unlockSessionId)
			: apiLibraryTreeQueryKey(connection, libraryId);
		const cached =
			changed && queryClient.getQueryState<AppCoreLibraryTreeView>(queryKey);
		const current = cached?.data;
		// Never recreate a locked vault's cache or race a tree read that could undo
		// this write.
		const canPatchNode =
			changed &&
			cached?.fetchStatus === "idle" &&
			cached.status === "success" &&
			current?.library.kind === "normal" &&
			current.nodes.some((node) => node.id === changed.id);
		if (canPatchNode) {
			queryClient.setQueryData<AppCoreLibraryTreeView>(queryKey, {
				...current,
				nodes: current.nodes.map((node) =>
					node.id === changed.id ? changed : node,
				),
			});
		}
		await Promise.all([
			queryClient.invalidateQueries({
				queryKey,
				// The response has no library clock. Revalidate on the next read.
				refetchType: canPatchNode ? "none" : "active",
			}),
			queryClient.invalidateQueries({
				queryKey: apiSearchQueryKey(connection),
			}),
			queryClient.invalidateQueries({
				queryKey: apiAuditEventsQueryKey(connection),
			}),
		]);
	};
}

export function upsertLibrary(
	current: NormalLibrary[],
	nextLibrary: NormalLibrary,
) {
	const byId = new Map(current.map((library) => [library.id, library]));
	byId.set(nextLibrary.id, nextLibrary);
	return Array.from(byId.values()).sort((left, right) =>
		right.updatedAt.localeCompare(left.updatedAt),
	);
}
