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
import {
	useAppCoreApiBaseUrl,
	useAppCoreSelectedAuthSource,
} from "@ethaxon/amagi-app-core/infra/settings";
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import { createFileRoute, useNavigate } from "@tanstack/solid-router";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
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
	const apiBaseUrl = useAppCoreApiBaseUrl();
	const selectedAuthSource = useAppCoreSelectedAuthSource();
	const search = Route.useSearch();
	const [statusMessage, setStatusMessage] = createSignal<string | null>(null);
	const [actionError, setActionError] = createSignal<string | null>(null);

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
	const librariesKey = createMemo(() =>
		dashboardLibrariesQueryKey(connectionOptions()),
	);
	const librariesQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: librariesKey(),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("dashboard client is unavailable");
				}
				return activeClient.listLibraries();
			},
			enabled: activeClient !== null,
		};
	});

	const libraries = createMemo(() =>
		librariesQuery.isSuccess ? (librariesQuery.data ?? []) : [],
	);
	const selectedLibraryId = createMemo(() => {
		const list = libraries();
		const requested = search().libraryId;
		return requested && list.some((library) => library.id === requested)
			? requested
			: (list[0]?.id ?? null);
	});

	const treeQuery = useQuery(() => {
		const activeClient = client();
		const libraryId = selectedLibraryId();
		return {
			queryKey: libraryId
				? dashboardLibraryTreeQueryKey(connectionOptions(), libraryId)
				: [...librariesKey(), "tree", "unselected"],
			queryFn: async () => {
				if (!activeClient || !libraryId) {
					throw new Error("library selection is required");
				}
				return activeClient.getLibraryTree(libraryId);
			},
			enabled: activeClient !== null && libraryId !== null,
		};
	});

	const treeData = createMemo(() =>
		treeQuery.isSuccess ? (treeQuery.data ?? null) : null,
	);

	const selectedNodeId = createMemo(() => {
		const nodes = treeData()?.nodes ?? [];
		const requested = search().nodeId;
		return requested && nodes.some((node) => node.id === requested)
			? requested
			: (nodes[0]?.id ?? null);
	});

	createEffect(
		() => ({
			requested: search().libraryId,
			selected: selectedLibraryId(),
		}),
		({ requested, selected }) => {
			if (selected && requested !== selected) {
				void navigate({
					replace: true,
					search: (current) => ({
						...current,
						libraryId: selected,
					}),
				});
			}
		},
	);

	createEffect(
		() => ({
			requested: search().nodeId,
			selected: selectedNodeId(),
		}),
		({ requested, selected }) => {
			if (selected && requested !== selected) {
				void navigate({
					replace: true,
					search: (current) => ({
						...current,
						nodeId: selected,
					}),
				});
			}
		},
	);

	async function refreshLibraryTree(libraryId: string) {
		const activeClient = client();
		if (!activeClient) {
			return null;
		}
		const nextTree = await queryClient.fetchQuery({
			queryKey: dashboardLibraryTreeQueryKey(connectionOptions(), libraryId),
			queryFn: () => activeClient.getLibraryTree(libraryId),
		});
		const currentNodeId = search().nodeId;
		const nextNodeId = nextTree.nodes.some((node) => node.id === currentNodeId)
			? currentNodeId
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

	const createLibraryMutation = useMutation(() => ({
		mutationFn: async (name: string) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("dashboard client is unavailable");
			}
			return activeClient.createLibrary({ kind: "normal", name });
		},
		onSuccess: async (tree) => {
			queryClient.setQueryData<AppCoreLibraryView[]>(
				librariesKey(),
				(current = []) => upsertLibrary(current, tree.library),
			);
			queryClient.setQueryData(
				dashboardLibraryTreeQueryKey(connectionOptions(), tree.library.id),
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
	}));

	type TreeMutationInput =
		| { kind: "create"; input: AppCoreCreateNodeInput }
		| { kind: "update"; nodeId: string; input: AppCoreUpdateNodeInput }
		| { kind: "move"; nodeId: string; input: AppCoreMoveNodeInput }
		| { kind: "delete"; nodeId: string; recursive: boolean }
		| { kind: "restore"; nodeId: string };

	const treeMutation = useMutation(() => ({
		mutationFn: async (input: TreeMutationInput) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("dashboard client is unavailable");
			}
			switch (input.kind) {
				case "create": {
					const libraryId = selectedLibraryId();
					if (!libraryId) {
						throw new Error("Select a library before creating nodes.");
					}
					const node = await activeClient.createNode({
						libraryId,
						input: input.input,
					});
					return { kind: input.kind, node };
				}
				case "update": {
					const node = await activeClient.updateNode({
						nodeId: input.nodeId,
						input: input.input,
					});
					return { kind: input.kind, node };
				}
				case "move": {
					const node = await activeClient.moveNode({
						nodeId: input.nodeId,
						input: input.input,
					});
					return { kind: input.kind, node };
				}
				case "delete": {
					const node = await activeClient.deleteNode({
						nodeId: input.nodeId,
						input: { recursive: input.recursive },
					});
					return { kind: input.kind, node };
				}
				case "restore": {
					const node = await activeClient.restoreNode(input.nodeId);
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
	}));

	const treeState = createMemo<"loading" | "empty" | "error" | "ready">(() => {
		if (selectedLibraryId() === null) {
			return "empty";
		}
		if (treeQuery.isLoading) {
			return "loading";
		}
		if (treeQuery.error) {
			return "error";
		}
		return (treeData()?.nodes.length ?? 0) === 0 ? "empty" : "ready";
	});

	return (
		<div class="space-y-6">
			<div class="space-y-2">
				<p class="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Libraries
				</p>
				<h1 class="font-heading font-semibold text-3xl tracking-tight">
					Dashboard library workspace
				</h1>
				<p class="max-w-3xl text-base-content/70">
					This route is now the source of truth for the dashboard bookmark UI.
					It is driven by TanStack Router search state plus a host-injected
					dashboard client, not by a host-owned mega component.
				</p>
			</div>
			<Show when={statusMessage()}>
				{(message) => (
					<div class="alert alert-info alert-soft text-sm">
						<span>{message()}</span>
					</div>
				)}
			</Show>
			<Show when={actionError() || librariesQuery.error}>
				<div class="alert alert-error alert-soft text-sm">
					<span>
						{actionError() ??
							librariesQuery.error?.message ??
							"The dashboard data client failed."}
					</span>
				</div>
			</Show>
			<LibrariesWorkspace
				busy={
					createLibraryMutation.isPending ||
					treeMutation.isPending ||
					librariesQuery.isFetching ||
					treeQuery.isFetching
				}
				libraries={libraries()}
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
					const libraryId = selectedLibraryId();
					if (libraryId) {
						void refreshLibraryTree(libraryId);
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
				selectedLibraryId={selectedLibraryId()}
				selectedNodeId={selectedNodeId()}
				tree={treeData()}
				treeError={treeQuery.error?.message}
				treeState={treeState()}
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
