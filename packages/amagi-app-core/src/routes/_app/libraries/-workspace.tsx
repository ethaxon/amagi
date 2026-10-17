import type {
	AppCoreBookmarkNodeType,
	AppCoreBookmarkNodeView,
	AppCoreCreateNodeInput,
	AppCoreLibraryTreeView,
	AppCoreLibraryView,
	AppCoreMoveNodeInput,
	AppCoreUpdateNodeInput,
} from "@ethaxon/amagi-app-core/infra/dashboard-client";
import {
	ArrowRightLeft,
	BookMarked,
	FolderTree,
	Plus,
	RefreshCw,
	RotateCcw,
	Save,
	Trash2,
} from "@lucide/solid";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";

interface BookmarkTreeItem {
	node: AppCoreBookmarkNodeView;
	children: BookmarkTreeItem[];
}

export interface LibrariesWorkspaceProps {
	libraries: AppCoreLibraryView[];
	selectedLibraryId: string | null;
	selectedNodeId: string | null;
	tree: AppCoreLibraryTreeView | null;
	treeState: "loading" | "empty" | "error" | "ready";
	treeError?: string | null;
	busy?: boolean;
	onRefresh: () => void;
	onSelectLibrary: (libraryId: string) => void;
	onCreateLibrary: (name: string) => void;
	onSelectNode: (nodeId: string) => void;
	onCreateNode: (input: AppCoreCreateNodeInput) => void;
	onUpdateNode: (nodeId: string, input: AppCoreUpdateNodeInput) => void;
	onMoveNode: (nodeId: string, input: AppCoreMoveNodeInput) => void;
	onDeleteNode: (nodeId: string, recursive: boolean) => void;
	onRestoreNode: (nodeId: string) => void;
}

export function LibrariesWorkspace(props: LibrariesWorkspaceProps) {
	const [libraryName, setLibraryName] = createSignal("Default");
	const [createNodeType, setCreateNodeType] =
		createSignal<AppCoreBookmarkNodeType>("bookmark");
	const [createNodeTitle, setCreateNodeTitle] = createSignal("");
	const [createNodeUrl, setCreateNodeUrl] = createSignal("https://example.com");

	const treeItems = createMemo(() => buildTreeItems(props.tree?.nodes ?? []));
	const selectedNode = createMemo(() => {
		const tree = props.tree;
		if (!tree) {
			return null;
		}
		return (
			tree.nodes.find((node) => node.id === props.selectedNodeId) ??
			tree.nodes[0] ??
			null
		);
	});
	const folderOptions = createMemo(() =>
		(props.tree?.nodes ?? []).filter(
			(node) => node.nodeType === "folder" && !node.isDeleted,
		),
	);
	const createParentId = createMemo(() => {
		const node = selectedNode();
		return node?.nodeType === "folder"
			? node.id
			: (node?.parentId ?? folderOptions()[0]?.id ?? "");
	});

	const [editTitle, setEditTitle] = createSignal("");
	const [editUrl, setEditUrl] = createSignal("");
	const [editSortKey, setEditSortKey] = createSignal("");
	const [moveParentId, setMoveParentId] = createSignal("");
	const [moveSortKey, setMoveSortKey] = createSignal("");

	createEffect(
		() => ({
			node: selectedNode(),
			defaultFolderId: folderOptions()[0]?.id ?? "",
		}),
		({ node, defaultFolderId }) => {
			setEditTitle(node?.title ?? "");
			setEditUrl(node?.url ?? "");
			setEditSortKey(node?.sortKey ?? "manual");
			setMoveParentId(node?.parentId ?? defaultFolderId);
			setMoveSortKey(node?.sortKey ?? "manual");
		},
	);

	const isBusy = () => props.busy ?? false;

	return (
		<div class="grid gap-6 2xl:grid-cols-[16rem_minmax(0,1.2fr)_minmax(22rem,0.9fr)]">
			<div class="card border border-base-300 bg-base-100 shadow-xs">
				<div class="card-body gap-4">
					<div class="space-y-1">
						<h2 class="card-title text-lg">Libraries</h2>
						<p class="text-base-content/70 text-xs">
							Pick the active normal library, or create a new one to unlock the
							bookmark workspace.
						</p>
					</div>
					<div class="space-y-2">
						<Show
							fallback={
								<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
									No normal library exists yet.
								</p>
							}
							when={props.libraries.length > 0}
						>
							<For each={props.libraries}>
								{(library) => (
									<button
										class={[
											"btn btn-sm w-full justify-start gap-2",
											library.id === props.selectedLibraryId
												? "btn-secondary"
												: "btn-ghost",
										]}
										onClick={() => props.onSelectLibrary(library.id)}
										type="button"
									>
										<BookMarked class="size-4 shrink-0" />
										<span class="truncate">{library.name}</span>
									</button>
								)}
							</For>
						</Show>
					</div>
					<div class="divider my-0" />
					<form
						class="space-y-3"
						onSubmit={(event) => {
							event.preventDefault();
							const name = libraryName().trim();
							if (!name) {
								return;
							}
							props.onCreateLibrary(name);
						}}
					>
						<fieldset class="fieldset gap-2">
							<label
								class="label font-medium text-sm"
								for="libraries-create-name"
							>
								New library
							</label>
							<input
								class="input input-bordered w-full"
								id="libraries-create-name"
								onChange={(event) => setLibraryName(event.currentTarget.value)}
								onInput={(event) => setLibraryName(event.currentTarget.value)}
								placeholder="Default"
								type="text"
								value={libraryName()}
							/>
						</fieldset>
						<button
							class="btn btn-primary btn-sm"
							disabled={isBusy() || libraryName().trim().length === 0}
							type="submit"
						>
							<Plus class="size-4" />
							Create normal library
						</button>
					</form>
				</div>
			</div>
			<div class="card border border-base-300 bg-base-100 shadow-xs">
				<div class="card-body gap-5">
					<div class="flex flex-wrap items-start justify-between gap-3">
						<div class="space-y-1">
							<h2 class="card-title text-lg">
								{props.tree?.library.name ?? "Library workspace"}
							</h2>
							<p class="text-base-content/70 text-xs">
								Browse the current tree, create new nodes, and select an item to
								edit it in the inspector.
							</p>
						</div>
						<button
							class="btn btn-outline btn-sm"
							onClick={() => props.onRefresh()}
							type="button"
						>
							<RefreshCw class="size-4" />
							Refresh
						</button>
					</div>
					<Show when={props.treeState === "loading"}>
						<div class="alert alert-soft text-sm">
							<span class="loading loading-spinner loading-xs" />
							<span>Loading bookmark tree...</span>
						</div>
					</Show>
					<Show when={props.treeState === "error"}>
						<div class="alert alert-error alert-soft text-sm">
							<span>
								{props.treeError ?? "The bookmark tree could not be loaded."}
							</span>
						</div>
					</Show>
					<Show when={props.treeState === "empty"}>
						<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
							Create your first library to start managing bookmarks here.
						</p>
					</Show>
					<Show when={props.tree && props.treeState === "ready"}>
						<form
							class="grid gap-3 rounded-box border border-base-300 bg-base-200/40 p-4"
							onSubmit={(event) => {
								event.preventDefault();
								const parentId = createParentId();
								if (!parentId) {
									return;
								}
								const nodeType = createNodeType();
								props.onCreateNode({
									parentId,
									nodeType,
									title: createNodeTitle().trim() || defaultNodeTitle(nodeType),
									url:
										nodeType === "bookmark"
											? createNodeUrl().trim() || "https://example.com"
											: undefined,
									sortKey: "manual",
								});
							}}
						>
							<div class="flex items-center gap-2">
								<FolderTree class="size-4 text-primary" />
								<p class="font-medium text-sm">Create a node</p>
							</div>
							<div class="grid gap-3 lg:grid-cols-[12rem_minmax(0,1fr)]">
								<div class="space-y-1">
									<label
										class="label font-medium text-xs"
										for="libraries-create-node-type"
									>
										Node type
									</label>
									<select
										class="select select-bordered w-full"
										id="libraries-create-node-type"
										onChange={(event) =>
											setCreateNodeType(
												event.currentTarget.value as AppCoreBookmarkNodeType,
											)
										}
										value={createNodeType()}
									>
										<option value="bookmark">Bookmark</option>
										<option value="folder">Folder</option>
										<option value="separator">Separator</option>
									</select>
								</div>
								<div class="space-y-1">
									<label
										class="label font-medium text-xs"
										for="libraries-create-node-title"
									>
										Title
									</label>
									<input
										class="input input-bordered w-full"
										id="libraries-create-node-title"
										onChange={(event) =>
											setCreateNodeTitle(event.currentTarget.value)
										}
										onInput={(event) =>
											setCreateNodeTitle(event.currentTarget.value)
										}
										placeholder={defaultNodeTitle(createNodeType())}
										type="text"
										value={createNodeTitle()}
									/>
								</div>
							</div>
							<Show when={createNodeType() === "bookmark"}>
								<div class="space-y-1">
									<label
										class="label font-medium text-xs"
										for="libraries-create-node-url"
									>
										URL
									</label>
									<input
										class="input input-bordered w-full"
										id="libraries-create-node-url"
										onChange={(event) =>
											setCreateNodeUrl(event.currentTarget.value)
										}
										onInput={(event) =>
											setCreateNodeUrl(event.currentTarget.value)
										}
										placeholder="https://example.com"
										type="text"
										value={createNodeUrl()}
									/>
								</div>
							</Show>
							<div>
								<button
									class="btn btn-primary btn-sm"
									disabled={isBusy() || !createParentId()}
									type="submit"
								>
									<Plus class="size-4" />
									Create node
								</button>
							</div>
						</form>
						<div class="space-y-2">
							<For each={treeItems()}>
								{(item) => (
									<TreeNodeRow
										depth={0}
										item={item}
										onSelectNode={(nodeId) => props.onSelectNode(nodeId)}
										selectedNodeId={selectedNode()?.id ?? null}
									/>
								)}
							</For>
						</div>
					</Show>
				</div>
			</div>
			<div class="card border border-base-300 bg-base-100 shadow-xs">
				<div class="card-body gap-5">
					<div class="space-y-1">
						<h2 class="card-title text-lg">Inspector</h2>
						<p class="text-base-content/70 text-xs">
							Edit the selected node, move it, delete it, or restore it if it
							has already been soft-deleted.
						</p>
					</div>
					<Show
						fallback={
							<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
								Select a node to inspect it.
							</p>
						}
						when={selectedNode()}
					>
						{(node) => (
							<>
								<div class="flex flex-wrap items-center gap-2">
									<span class="badge badge-outline badge-sm">
										{node().nodeType}
									</span>
									<Show when={node().isDeleted}>
										<span class="badge badge-error badge-sm">Deleted</span>
									</Show>
								</div>
								<form
									class="space-y-4"
									onSubmit={(event) => {
										event.preventDefault();
										const current = node();
										props.onUpdateNode(current.id, {
											title: editTitle().trim() || current.title,
											url:
												current.nodeType === "bookmark"
													? editUrl().trim() || current.url || ""
													: undefined,
											sortKey: editSortKey().trim() || current.sortKey,
										});
									}}
								>
									<fieldset class="fieldset gap-3">
										<div class="space-y-1">
											<label
												class="label font-medium text-xs"
												for="libraries-edit-node-title"
											>
												Title
											</label>
											<input
												class="input input-bordered w-full"
												disabled={isBusy() || node().isDeleted}
												id="libraries-edit-node-title"
												onChange={(event) =>
													setEditTitle(event.currentTarget.value)
												}
												onInput={(event) =>
													setEditTitle(event.currentTarget.value)
												}
												type="text"
												value={editTitle()}
											/>
										</div>
										<Show when={node().nodeType === "bookmark"}>
											<div class="space-y-1">
												<label
													class="label font-medium text-xs"
													for="libraries-edit-node-url"
												>
													URL
												</label>
												<input
													class="input input-bordered w-full"
													disabled={isBusy() || node().isDeleted}
													id="libraries-edit-node-url"
													onChange={(event) =>
														setEditUrl(event.currentTarget.value)
													}
													onInput={(event) =>
														setEditUrl(event.currentTarget.value)
													}
													type="text"
													value={editUrl()}
												/>
											</div>
										</Show>
										<div class="space-y-1">
											<label
												class="label font-medium text-xs"
												for="libraries-edit-node-sort-key"
											>
												Sort key
											</label>
											<input
												class="input input-bordered w-full"
												disabled={isBusy() || node().isDeleted}
												id="libraries-edit-node-sort-key"
												onChange={(event) =>
													setEditSortKey(event.currentTarget.value)
												}
												onInput={(event) =>
													setEditSortKey(event.currentTarget.value)
												}
												type="text"
												value={editSortKey()}
											/>
										</div>
									</fieldset>
									<button
										class="btn btn-primary btn-sm"
										disabled={isBusy() || node().isDeleted}
										type="submit"
									>
										<Save class="size-4" />
										Save changes
									</button>
								</form>
								<div class="divider my-0" />
								<form
									class="space-y-4"
									onSubmit={(event) => {
										event.preventDefault();
										const parentId = moveParentId();
										if (!parentId) {
											return;
										}
										const current = node();
										props.onMoveNode(current.id, {
											parentId,
											sortKey: moveSortKey().trim() || current.sortKey,
										});
									}}
								>
									<fieldset class="fieldset gap-3">
										<div class="space-y-1">
											<label
												class="label font-medium text-xs"
												for="libraries-move-parent-id"
											>
												Move to folder
											</label>
											<select
												class="select select-bordered w-full"
												disabled={isBusy() || node().isDeleted}
												id="libraries-move-parent-id"
												onChange={(event) =>
													setMoveParentId(event.currentTarget.value)
												}
												value={moveParentId()}
											>
												<option value="">Select a folder</option>
												<For
													each={folderOptions().filter(
														(folder) => folder.id !== node().id,
													)}
												>
													{(folder) => (
														<option value={folder.id}>{folder.title}</option>
													)}
												</For>
											</select>
										</div>
										<div class="space-y-1">
											<label
												class="label font-medium text-xs"
												for="libraries-move-sort-key"
											>
												Move sort key
											</label>
											<input
												class="input input-bordered w-full"
												disabled={isBusy() || node().isDeleted}
												id="libraries-move-sort-key"
												onChange={(event) =>
													setMoveSortKey(event.currentTarget.value)
												}
												onInput={(event) =>
													setMoveSortKey(event.currentTarget.value)
												}
												type="text"
												value={moveSortKey()}
											/>
											<p class="text-base-content/60 text-xs">
												Server-side validation still owns invalid move
												rejection.
											</p>
										</div>
									</fieldset>
									<button
										class="btn btn-outline btn-sm"
										disabled={isBusy() || node().isDeleted || !moveParentId()}
										type="submit"
									>
										<ArrowRightLeft class="size-4" />
										Move node
									</button>
								</form>
								<div class="divider my-0" />
								<div class="flex flex-wrap gap-3">
									<button
										class="btn btn-error btn-sm"
										disabled={isBusy() || node().isDeleted}
										onClick={() => props.onDeleteNode(node().id, false)}
										type="button"
									>
										<Trash2 class="size-4" />
										Delete
									</button>
									<Show when={node().nodeType === "folder"}>
										<button
											class="btn btn-outline btn-sm"
											disabled={isBusy() || node().isDeleted}
											onClick={() => props.onDeleteNode(node().id, true)}
											type="button"
										>
											<Trash2 class="size-4" />
											Delete recursively
										</button>
									</Show>
									<button
										class="btn btn-secondary btn-sm"
										disabled={isBusy() || !node().isDeleted}
										onClick={() => props.onRestoreNode(node().id)}
										type="button"
									>
										<RotateCcw class="size-4" />
										Restore node
									</button>
								</div>
							</>
						)}
					</Show>
				</div>
			</div>
		</div>
	);
}

function buildTreeItems(nodes: AppCoreBookmarkNodeView[]): BookmarkTreeItem[] {
	const byParent = new Map<string, AppCoreBookmarkNodeView[]>();
	for (const node of nodes) {
		const key = node.parentId ?? "__root__";
		const siblings = byParent.get(key) ?? [];
		siblings.push(node);
		byParent.set(key, siblings);
	}
	for (const siblings of byParent.values()) {
		siblings.sort((left, right) => left.sortKey.localeCompare(right.sortKey));
	}
	const build = (node: AppCoreBookmarkNodeView): BookmarkTreeItem => ({
		node,
		children: (byParent.get(node.id) ?? []).map(build),
	});
	return (byParent.get("__root__") ?? []).map(build);
}

function defaultNodeTitle(nodeType: AppCoreBookmarkNodeType) {
	switch (nodeType) {
		case "folder":
			return "New folder";
		case "separator":
			return "Separator";
	}
	return "New bookmark";
}

function TreeNodeRow(props: {
	depth: number;
	item: BookmarkTreeItem;
	onSelectNode: (nodeId: string) => void;
	selectedNodeId: string | null;
}) {
	const active = createMemo(() => props.item.node.id === props.selectedNodeId);

	return (
		<div class="space-y-1">
			<button
				class={[
					"btn h-auto w-full justify-start gap-3 px-3 py-2 text-left font-normal",
					active() ? "btn-secondary" : "btn-ghost",
				]}
				onClick={() => props.onSelectNode(props.item.node.id)}
				style={{ "padding-inline-start": `${props.depth * 0.9 + 0.9}rem` }}
				type="button"
			>
				<span class="flex min-w-0 flex-1 flex-col">
					<span class="truncate font-medium">
						{props.item.node.title || props.item.node.nodeType}
					</span>
					<span class="truncate text-xs opacity-70">
						{props.item.node.nodeType === "bookmark"
							? (props.item.node.url ?? "No URL")
							: `${props.item.children.length} child node(s)`}
					</span>
				</span>
				<Show when={props.item.node.isDeleted}>
					<span class="badge badge-error badge-xs">Deleted</span>
				</Show>
			</button>
			<For each={props.item.children}>
				{(child) => (
					<TreeNodeRow
						depth={props.depth + 1}
						item={child}
						onSelectNode={props.onSelectNode}
						selectedNodeId={props.selectedNodeId}
					/>
				)}
			</For>
		</div>
	);
}
