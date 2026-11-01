import { useMutation } from "@tanstack/solid-query";
import { createMemo, For, Match, Show, Switch } from "solid-js";
import { toast } from "solid-sonner";
import type {
	AppCoreBatchNodesAction,
	AppCoreBatchNodesResponse,
	AppCoreBookmarkNodeView,
	AppCoreCreateNodeInput,
	AppCoreEnrichNodeInput,
	AppCoreMoveNodeInput,
} from "../../../api-client";
import {
	AppCoreBatchActionType,
	isVaultUnlockRequired,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { type Translate, useI18n } from "../../../i18n";
import type { LibraryBrowseLocation } from "./-browse-location";
import { LibrariesWorkspace } from "./-libraries-workspace";
import {
	useLibraryTree,
	useRefreshLibrary,
	type VaultTreeAccess,
} from "./-library-queries";
import type { NodeSaveInput } from "./-node-inspector";
import { displayTitle } from "./-tree-model";

/** A folder of a library, with what can be done to its bookmarks. */
export function LibraryPane(props: {
	libraryId: string;
	place: LibraryBrowseLocation;
	onPlaceChange: (
		update: (current: LibraryBrowseLocation) => LibraryBrowseLocation,
		options?: { replace?: boolean },
	) => void;
	/** Set when the library is a vault. */
	vault?: VaultTreeAccess;
}) {
	const { t } = useI18n();
	const { apiClient: client } = useAppServices();
	const { query: treeQuery, tree } = useLibraryTree(() => ({
		libraryId: props.libraryId,
		vault: props.vault,
	}));
	const inVault = () => props.vault !== undefined;
	const selectedNodeId = createMemo(
		() => tree()?.get(props.place.nodeId)?.id ?? null,
	);
	const folderId = createMemo(() => {
		const current = tree();
		const requested = current?.get(props.place.folderId);
		return requested?.nodeType === "folder" && !requested.isDeleted
			? requested.id
			: props.place.folderId === undefined
				? (current?.root?.id ?? null)
				: null;
	});

	const refreshLibrary = useRefreshLibrary(() => props.vault);

	type TreeMutationInput =
		| { kind: "create"; libraryId: string; input: AppCoreCreateNodeInput }
		| { kind: "save"; nodeId: string; input: NodeSaveInput }
		| { kind: "move"; nodeId: string; input: AppCoreMoveNodeInput }
		| { kind: "delete"; nodeId: string; recursive: boolean }
		| { kind: "restore"; nodeId: string; recursive: boolean };

	const treeMutation = useMutation(() => ({
		mutationFn: async (
			input: TreeMutationInput,
		): Promise<AppCoreBookmarkNodeView> => {
			const activeClient = inVault() ? client()?.vaultLibraries : client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			switch (input.kind) {
				case "create":
					return activeClient.createNode({
						libraryId: input.libraryId,
						input: input.input,
					});
				case "save": {
					const { nodeId } = input;
					const { update, move, meta } = input.input;
					let saved: AppCoreBookmarkNodeView | null = null;
					if (update) {
						saved = await activeClient.updateNode({ nodeId, input: update });
					}
					if (move) {
						saved = await activeClient.moveNode({ nodeId, input: move });
					}
					if (meta) {
						saved = await activeClient.updateNodeMeta({ nodeId, input: meta });
					}
					if (!saved) {
						throw new Error(t("libraries.thereIsNothingToSave"));
					}
					return saved;
				}
				case "move":
					return activeClient.moveNode({
						nodeId: input.nodeId,
						input: input.input,
					});
				case "delete":
					return activeClient.deleteNode({
						nodeId: input.nodeId,
						input: { recursive: input.recursive },
					});
				case "restore":
					return activeClient.restoreNode(input.nodeId, {
						recursive: input.recursive,
					});
			}
		},
		onSuccess: (node, input) => {
			const name = displayTitle(node, t);
			switch (input.kind) {
				case "create":
					toast.success(t("libraries.addedName", { name }));
					break;
				case "save":
					toast.success(t("common.savedName", { name }));
					break;
				case "move":
					toast.success(
						t("libraries.movedNameToFolder", {
							name,
							folder:
								tree()?.get(node.parentId)?.title ?? t("libraries.folder"),
						}),
					);
					break;
				case "restore":
					toast.success(
						input.recursive
							? t("libraries.restoredNameAndItsContents", { name })
							: t("libraries.restoredName", { name }),
					);
					break;
				case "delete":
					toast.success(
						t("libraries.deletedName", { name }),
						// Undoing a folder would also restore what was deleted in it before.
						input.recursive
							? undefined
							: {
									action: {
										label: t("libraries.undo"),
										onClick: () =>
											treeMutation.mutate({
												kind: "restore",
												nodeId: node.id,
												recursive: false,
											}),
									},
								},
					);
					if (!props.place.deleted) {
						props.onPlaceChange(
							(current) => ({
								...current,
								nodeId: undefined,
								folderId:
									current.folderId === node.id
										? (node.parentId ?? undefined)
										: current.folderId,
							}),
							{ replace: true },
						);
					}
					break;
			}
		},
		onError: (error) => {
			if (isVaultUnlockRequired(error)) {
				props.vault?.onUnlockRequired(props.libraryId);
			}
			toast.error(t("common.theChangeWasNotSaved"), {
				description: error instanceof Error ? error.message : String(error),
			});
		},
		// A recursive change or a partial save needs the full tree.
		onSettled: async (node, _error, input) => {
			const singleNode =
				(input.kind === "delete" || input.kind === "restore") &&
				!input.recursive;
			await refreshLibrary(
				node?.libraryId ?? props.libraryId,
				singleNode ? node : undefined,
			);
		},
	}));

	const enrichMutation = useMutation(() => ({
		mutationFn: async (input: {
			nodeId: string;
			input: AppCoreEnrichNodeInput;
		}) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return activeClient.enrichNode(input.nodeId, input.input);
		},
		onSettled: async () => {
			await refreshLibrary(props.libraryId);
		},
	}));

	const batchMutation = useMutation(() => ({
		mutationFn: async (input: {
			nodeIds: string[];
			action: AppCoreBatchNodesAction;
		}) => {
			const activeClient = inVault() ? client()?.vaultLibraries : client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return activeClient.batchNodes({ libraryId: props.libraryId, ...input });
		},
		onSuccess: (result, { nodeIds, action }) => {
			toast.success(
				batchMessage(
					result,
					action.type === AppCoreBatchActionType.Move
						? (tree()?.get(action.parentId)?.title ?? t("libraries.folder"))
						: "",
					t,
				),
				action.type === AppCoreBatchActionType.Delete && !action.recursive
					? {
							action: {
								label: t("libraries.undo"),
								onClick: () => {
									batchMutation
										.mutate({
											nodeIds,
											action: {
												type: AppCoreBatchActionType.Restore,
												recursive: false,
											},
										})
										.catch((error) =>
											toast.error(t("libraries.theItemsWereNotRestored"), {
												description:
													error instanceof Error
														? error.message
														: String(error),
											}),
										);
								},
							},
						}
					: undefined,
			);
			if (
				action.type === AppCoreBatchActionType.Delete &&
				!props.place.deleted &&
				props.place.nodeId &&
				nodeIds.includes(props.place.nodeId)
			) {
				props.onPlaceChange((current) => ({ ...current, nodeId: undefined }), {
					replace: true,
				});
			}
		},
		// The batch bar shows the failure; only the lock concerns the page.
		onError: (error) => {
			if (isVaultUnlockRequired(error)) {
				props.vault?.onUnlockRequired(props.libraryId);
			}
		},
		onSettled: async () => {
			await refreshLibrary(props.libraryId);
		},
	}));

	return (
		<Switch fallback={<TreeSkeleton />}>
			<Match when={treeQuery.error}>
				{(error) => (
					<LoadFailure
						message={error().message}
						onRetry={() => void treeQuery.refetch()}
						title={t("common.libraryCouldNotLoaded")}
					/>
				)}
			</Match>
			<Match when={tree()}>
				{(currentTree) => (
					<Show
						when={folderId()}
						fallback={
							<p class="page-gutter" role="alert">
								{t("transfer.folderMissing")}
							</p>
						}
					>
						{(currentFolderId) => (
							<LibrariesWorkspace
								busy={treeMutation.isPending || batchMutation.isPending}
								folderId={currentFolderId()}
								enrichingNodeId={
									enrichMutation.isPending
										? (enrichMutation.variables?.nodeId ?? null)
										: null
								}
								inVault={inVault()}
								onBatch={async (nodeIds, action) => {
									await batchMutation.mutate({ nodeIds, action });
								}}
								onCreateNode={async (input) => {
									return treeMutation
										.mutate({
											kind: "create",
											libraryId: props.libraryId,
											input,
										})
										.then(
											() => true,
											() => false,
										);
								}}
								onDeleteNode={(nodeId, recursive) =>
									treeMutation.mutate({ kind: "delete", nodeId, recursive })
								}
								onEnrichNode={async (nodeId, input) => {
									if (inVault()) {
										throw new Error(
											t("libraries.pageLookupDisabledVaultBookmarks"),
										);
									}
									return enrichMutation.mutate({ nodeId, input });
								}}
								onMoveNode={(nodeId, input) =>
									treeMutation.mutate({ kind: "move", nodeId, input })
								}
								onOpenFolder={(nextFolderId) =>
									props.onPlaceChange((current) => ({
										...current,
										// The library's own address already shows its root.
										folderId:
											nextFolderId === currentTree().root?.id
												? undefined
												: nextFolderId,
										nodeId: undefined,
									}))
								}
								onRestoreNode={(nodeId, recursive) =>
									treeMutation.mutate({ kind: "restore", nodeId, recursive })
								}
								onSaveNode={(nodeId, input) =>
									treeMutation.mutate({ kind: "save", nodeId, input })
								}
								onSelectNode={(nodeId) =>
									props.onPlaceChange(
										(current) => ({
											...current,
											nodeId: nodeId ?? undefined,
										}),
										{ replace: true },
									)
								}
								onShowDeletedChange={(showDeleted) =>
									props.onPlaceChange(
										(current) => ({
											...current,
											deleted: showDeleted || undefined,
										}),
										{ replace: true },
									)
								}
								onStarredOnlyChange={(starredOnly) =>
									props.onPlaceChange(
										(current) => ({
											...current,
											starred: starredOnly || undefined,
										}),
										{ replace: true },
									)
								}
								selectedNodeId={selectedNodeId()}
								showDeleted={props.place.deleted ?? false}
								starredOnly={props.place.starred ?? false}
								tree={currentTree()}
							/>
						)}
					</Show>
				)}
			</Match>
		</Switch>
	);
}

function batchMessage(
	result: AppCoreBatchNodesResponse,
	folderName: string,
	t: Translate,
): string {
	const count = result.affectedCount;
	switch (result.action) {
		case AppCoreBatchActionType.Move:
			return t("libraries.movedCountItemToFolder", {
				count,
				folder: folderName,
			});
		case AppCoreBatchActionType.Delete:
			return t("libraries.deletedCountItem", { count });
		case AppCoreBatchActionType.Restore:
			return t("libraries.restoredCountItem", { count });
		case AppCoreBatchActionType.AddTags:
			return t("libraries.addedTagsToCountBookmark", { count });
		case AppCoreBatchActionType.RemoveTags:
			return t("libraries.removedTagsFromCountBookmark", { count });
		case AppCoreBatchActionType.SetStarred:
			return t("libraries.updatedStarOnCountBookmark", { count });
	}
}

export function LoadFailure(props: {
	title: string;
	message: string;
	onRetry: () => void;
}) {
	const { t } = useI18n();
	return (
		<div class="page-gutter">
			<Notice
				actions={
					<button
						class="btn btn-sm"
						onClick={() => props.onRetry()}
						type="button"
					>
						{t("common.retry")}
					</button>
				}
				title={props.title}
				tone={NoticeTone.Error}
			>
				{props.message}
			</Notice>
		</div>
	);
}

export function TreeSkeleton() {
	const { t } = useI18n();
	return (
		<div
			aria-label={t("libraries.loadingLibrary")}
			class="workspace-sheet h-full control-stack panel-padding"
			role="status"
		>
			<For each={[62, 48, 70, 40, 56]}>
				{(width) => (
					<div
						class="h-5 animate-pulse rounded-field bg-surface-subtle"
						style={{ width: `${width}%` }}
					/>
				)}
			</For>
		</div>
	);
}
