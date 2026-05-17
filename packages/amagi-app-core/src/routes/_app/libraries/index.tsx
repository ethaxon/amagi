import type {
	AppCoreBookmarkNodeView,
	AppCoreCreateNodeInput,
	AppCoreLibraryView,
	AppCoreMoveNodeInput,
	AppCoreUpdateNodeInput,
} from "@ethaxon/amagi-app-core/infra/dashboard-client";
import {
	dashboardLibrariesQueryKey,
	dashboardLibraryTreeQueryKey,
	useAppCoreDashboardClient,
} from "@ethaxon/amagi-app-core/infra/dashboard-client";
import { useAppCoreClientRuntimeSnapshot } from "@ethaxon/amagi-app-core/infra/runtime";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { LibrariesWorkspace } from "./-workspace";

const librariesSearchSchema = z.object({
	libraryId: z.string().optional(),
	nodeId: z.string().optional(),
});

export const Route = createFileRoute("/_app/libraries/")({
	validateSearch: librariesSearchSchema,
	component: LibrariesRoute,
});

function LibrariesRoute() {
	const navigate = useNavigate({ from: "/libraries/" });
	const queryClient = useQueryClient();
	const client = useAppCoreDashboardClient();
	const snapshot = useAppCoreClientRuntimeSnapshot();
	const search = Route.useSearch();
	const [statusMessage, setStatusMessage] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const connectionOptions = useMemo(
		() => ({
			apiBaseUrl: snapshot.settings.apiBaseUrl,
			selectedAuthSource: snapshot.currentAuthSelection,
		}),
		[snapshot.currentAuthSelection, snapshot.settings.apiBaseUrl],
	);
	const librariesKey = dashboardLibrariesQueryKey(connectionOptions);
	const librariesQuery = useQuery({
		queryKey: librariesKey,
		queryFn: async () => {
			if (!client) {
				throw new Error("dashboard client is unavailable");
			}
			return client.listLibraries();
		},
		enabled: client !== null,
	});
	const libraries = librariesQuery.data ?? [];
	const selectedLibraryId =
		search.libraryId &&
		libraries.some((library) => library.id === search.libraryId)
			? search.libraryId
			: (libraries[0]?.id ?? null);
	const treeKey = selectedLibraryId
		? dashboardLibraryTreeQueryKey(connectionOptions, selectedLibraryId)
		: null;
	const treeQuery = useQuery({
		queryKey: treeKey ?? [...librariesKey, "tree", "unselected"],
		queryFn: async () => {
			if (!client || !selectedLibraryId) {
				throw new Error("library selection is required");
			}
			return client.getLibraryTree(selectedLibraryId);
		},
		enabled: client !== null && selectedLibraryId !== null,
	});
	const selectedNodeId =
		search.nodeId &&
		treeQuery.data?.nodes.some((node) => node.id === search.nodeId)
			? search.nodeId
			: (treeQuery.data?.nodes[0]?.id ?? null);

	useEffect(() => {
		if (selectedLibraryId && search.libraryId !== selectedLibraryId) {
			void navigate({
				replace: true,
				search: (current) => ({
					...current,
					libraryId: selectedLibraryId,
				}),
			});
		}
	}, [navigate, search.libraryId, selectedLibraryId]);

	useEffect(() => {
		if (selectedNodeId && search.nodeId !== selectedNodeId) {
			void navigate({
				replace: true,
				search: (current) => ({
					...current,
					nodeId: selectedNodeId,
				}),
			});
		}
	}, [navigate, search.nodeId, selectedNodeId]);

	async function refreshLibraryTree(libraryId: string) {
		if (!client) {
			return null;
		}
		const nextTree = await queryClient.fetchQuery({
			queryKey: dashboardLibraryTreeQueryKey(connectionOptions, libraryId),
			queryFn: () => client.getLibraryTree(libraryId),
		});
		const nextNodeId = nextTree.nodes.some((node) => node.id === search.nodeId)
			? search.nodeId
			: (nextTree.nodes[0]?.id ?? undefined);
		await navigate({
			replace: true,
			search: (current) => ({
				...current,
				libraryId,
				nodeId: nextNodeId,
			}),
		});
		return nextTree;
	}

	const createLibraryMutation = useMutation({
		mutationFn: async (name: string) => {
			if (!client) {
				throw new Error("dashboard client is unavailable");
			}
			return client.createLibrary({ kind: "normal", name });
		},
		onSuccess: async (tree) => {
			queryClient.setQueryData<AppCoreLibraryView[]>(
				librariesKey,
				(current = []) => upsertLibrary(current, tree.library),
			);
			queryClient.setQueryData(
				dashboardLibraryTreeQueryKey(connectionOptions, tree.library.id),
				tree,
			);
			setActionError(null);
			setStatusMessage(`Created normal library ${tree.library.name}.`);
			await navigate({
				replace: true,
				search: (current) => ({
					...current,
					libraryId: tree.library.id,
					nodeId: tree.nodes[0]?.id,
				}),
			});
		},
		onError: (error) => {
			setActionError(error instanceof Error ? error.message : String(error));
		},
	});

	type TreeMutationInput =
		| { kind: "create"; input: AppCoreCreateNodeInput }
		| { kind: "update"; nodeId: string; input: AppCoreUpdateNodeInput }
		| { kind: "move"; nodeId: string; input: AppCoreMoveNodeInput }
		| { kind: "delete"; nodeId: string; recursive: boolean }
		| { kind: "restore"; nodeId: string };

	const treeMutation = useMutation({
		mutationFn: async (input: TreeMutationInput) => {
			if (!client) {
				throw new Error("dashboard client is unavailable");
			}
			switch (input.kind) {
				case "create": {
					if (!selectedLibraryId) {
						throw new Error("Select a library before creating nodes.");
					}
					const node = await client.createNode({
						libraryId: selectedLibraryId,
						input: input.input,
					});
					return { kind: input.kind, node };
				}
				case "update": {
					const node = await client.updateNode({
						nodeId: input.nodeId,
						input: input.input,
					});
					return { kind: input.kind, node };
				}
				case "move": {
					const node = await client.moveNode({
						nodeId: input.nodeId,
						input: input.input,
					});
					return { kind: input.kind, node };
				}
				case "delete": {
					const node = await client.deleteNode({
						nodeId: input.nodeId,
						input: { recursive: input.recursive },
					});
					return { kind: input.kind, node };
				}
				case "restore": {
					const node = await client.restoreNode(input.nodeId);
					return { kind: input.kind, node };
				}
			}
		},
		onSuccess: async ({ kind, node }) => {
			await refreshLibraryTree(node.libraryId);
			setActionError(null);
			setStatusMessage(buildMutationMessage(kind, node));
		},
		onError: (error) => {
			setActionError(error instanceof Error ? error.message : String(error));
		},
	});

	return (
		<div className="space-y-6">
			<div className="space-y-2">
				<p className="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Libraries
				</p>
				<h1 className="font-heading text-3xl tracking-tight">
					Dashboard library workspace
				</h1>
				<p className="max-w-3xl text-muted-foreground">
					This route is now the source of truth for the dashboard bookmark UI.
					It is driven by TanStack Router search state plus a host-injected
					dashboard client, not by a host-owned mega component.
				</p>
			</div>
			{statusMessage ? (
				<p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
					{statusMessage}
				</p>
			) : null}
			{actionError || librariesQuery.error ? (
				<p className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
					{actionError ??
						librariesQuery.error?.message ??
						"The dashboard data client failed."}
				</p>
			) : null}
			<LibrariesWorkspace
				busy={
					createLibraryMutation.isPending ||
					treeMutation.isPending ||
					librariesQuery.isFetching ||
					treeQuery.isFetching
				}
				libraries={libraries}
				onCreateLibrary={(name) => {
					setStatusMessage(null);
					createLibraryMutation.mutate(name);
				}}
				onCreateNode={(input) => {
					setStatusMessage(null);
					treeMutation.mutate({ kind: "create", input });
				}}
				onDeleteNode={(nodeId, recursive) => {
					setStatusMessage(null);
					treeMutation.mutate({ kind: "delete", nodeId, recursive });
				}}
				onMoveNode={(nodeId, input) => {
					setStatusMessage(null);
					treeMutation.mutate({ kind: "move", nodeId, input });
				}}
				onRefresh={() => {
					setStatusMessage(null);
					setActionError(null);
					void librariesQuery.refetch();
					if (selectedLibraryId) {
						void refreshLibraryTree(selectedLibraryId);
					}
				}}
				onRestoreNode={(nodeId) => {
					setStatusMessage(null);
					treeMutation.mutate({ kind: "restore", nodeId });
				}}
				onSelectLibrary={(libraryId) => {
					void navigate({
						replace: true,
						search: (current) => ({
							...current,
							libraryId,
							nodeId: undefined,
						}),
					});
				}}
				onSelectNode={(nodeId) => {
					void navigate({
						replace: true,
						search: (current) => ({
							...current,
							nodeId,
						}),
					});
				}}
				onUpdateNode={(nodeId, input) => {
					setStatusMessage(null);
					treeMutation.mutate({ kind: "update", nodeId, input });
				}}
				selectedLibraryId={selectedLibraryId}
				selectedNodeId={selectedNodeId}
				tree={treeQuery.data ?? null}
				treeError={treeQuery.error?.message}
				treeState={
					selectedLibraryId === null
						? "empty"
						: treeQuery.isLoading
							? "loading"
							: treeQuery.error
								? "error"
								: (treeQuery.data?.nodes.length ?? 0) === 0
									? "empty"
									: "ready"
				}
			/>
		</div>
	);
}

function upsertLibrary(
	current: AppCoreLibraryView[],
	nextLibrary: AppCoreLibraryView,
) {
	const byId = new Map(current.map((library) => [library.id, library]));
	byId.set(nextLibrary.id, nextLibrary);
	return Array.from(byId.values()).sort((left, right) =>
		right.updatedAt.localeCompare(left.updatedAt),
	);
}

function buildMutationMessage(
	kind: "create" | "update" | "move" | "delete" | "restore",
	node: AppCoreBookmarkNodeView,
) {
	switch (kind) {
		case "create":
			return `Created node ${node.title}.`;
		case "update":
			return `Updated node ${node.title}.`;
		case "move":
			return `Moved node ${node.title}.`;
		case "delete":
			return `Deleted node ${node.title}.`;
		case "restore":
			return `Restored node ${node.title}.`;
	}
}
