import { Badge } from "@ethaxon/amagi-app-core/components/ui/badge";
import { Button } from "@ethaxon/amagi-app-core/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@ethaxon/amagi-app-core/components/ui/card";
import {
	Field,
	FieldContent,
	FieldDescription,
	FieldLabel,
	FieldSet,
} from "@ethaxon/amagi-app-core/components/ui/field";
import { Input } from "@ethaxon/amagi-app-core/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@ethaxon/amagi-app-core/components/ui/select";
import { Separator } from "@ethaxon/amagi-app-core/components/ui/separator";
import type {
	AppCoreBookmarkNodeType,
	AppCoreBookmarkNodeView,
	AppCoreCreateNodeInput,
	AppCoreLibraryTreeView,
	AppCoreLibraryView,
	AppCoreMoveNodeInput,
	AppCoreUpdateNodeInput,
} from "@ethaxon/amagi-app-core/infra/dashboard-client";
import { cn } from "@ethaxon/amagi-app-core/infra/utils";
import {
	ArrowRightLeft,
	BookMarked,
	FolderTree,
	Plus,
	RefreshCw,
	RotateCcw,
	Save,
	Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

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

export function LibrariesWorkspace({
	busy = false,
	libraries,
	onCreateLibrary,
	onCreateNode,
	onDeleteNode,
	onMoveNode,
	onRefresh,
	onRestoreNode,
	onSelectLibrary,
	onSelectNode,
	onUpdateNode,
	selectedLibraryId,
	selectedNodeId,
	tree,
	treeError,
	treeState,
}: LibrariesWorkspaceProps) {
	const [libraryName, setLibraryName] = useState("Default");
	const [createNodeType, setCreateNodeType] =
		useState<AppCoreBookmarkNodeType>("bookmark");
	const [createNodeTitle, setCreateNodeTitle] = useState("");
	const [createNodeUrl, setCreateNodeUrl] = useState("https://example.com");
	const treeItems = useMemo(
		() => buildTreeItems(tree?.nodes ?? []),
		[tree?.nodes],
	);
	const selectedNode = useMemo(() => {
		if (!tree) {
			return null;
		}
		return (
			tree.nodes.find((node) => node.id === selectedNodeId) ??
			tree.nodes[0] ??
			null
		);
	}, [selectedNodeId, tree]);
	const folderOptions = useMemo(() => {
		return (tree?.nodes ?? []).filter(
			(node) => node.nodeType === "folder" && !node.isDeleted,
		);
	}, [tree]);
	const createParentId =
		selectedNode?.nodeType === "folder"
			? selectedNode.id
			: (selectedNode?.parentId ?? folderOptions[0]?.id ?? "");
	const [editTitle, setEditTitle] = useState("");
	const [editUrl, setEditUrl] = useState("");
	const [editSortKey, setEditSortKey] = useState("");
	const [moveParentId, setMoveParentId] = useState("");
	const [moveSortKey, setMoveSortKey] = useState("");

	useEffect(() => {
		setEditTitle(selectedNode?.title ?? "");
		setEditUrl(selectedNode?.url ?? "");
		setEditSortKey(selectedNode?.sortKey ?? "manual");
		setMoveParentId(selectedNode?.parentId ?? folderOptions[0]?.id ?? "");
		setMoveSortKey(selectedNode?.sortKey ?? "manual");
	}, [
		folderOptions,
		selectedNode?.parentId,
		selectedNode?.sortKey,
		selectedNode?.title,
		selectedNode?.url,
	]);

	return (
		<div className="grid gap-6 2xl:grid-cols-[16rem_minmax(0,1.2fr)_minmax(22rem,0.9fr)]">
			<Card>
				<CardHeader>
					<CardTitle>Libraries</CardTitle>
					<CardDescription>
						Pick the active normal library, or create a new one to unlock the
						bookmark workspace.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="space-y-2">
						{libraries.length > 0 ? (
							libraries.map((library) => (
								<Button
									className="w-full justify-start"
									key={library.id}
									onClick={() => onSelectLibrary(library.id)}
									variant={
										library.id === selectedLibraryId ? "secondary" : "ghost"
									}
								>
									<BookMarked className="size-4" />
									<span className="truncate">{library.name}</span>
								</Button>
							))
						) : (
							<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
								No normal library exists yet.
							</p>
						)}
					</div>
					<Separator />
					<form
						className="space-y-3"
						onSubmit={(event) => {
							event.preventDefault();
							const name = libraryName.trim();
							if (!name) {
								return;
							}
							onCreateLibrary(name);
						}}
					>
						<FieldSet>
							<Field>
								<FieldLabel htmlFor="libraries-create-name">
									New library
								</FieldLabel>
								<FieldContent>
									<Input
										id="libraries-create-name"
										placeholder="Default"
										value={libraryName}
										onChange={(event) => setLibraryName(event.target.value)}
									/>
								</FieldContent>
							</Field>
						</FieldSet>
						<Button
							disabled={busy || libraryName.trim().length === 0}
							type="submit"
						>
							<Plus className="size-4" />
							Create normal library
						</Button>
					</form>
				</CardContent>
			</Card>
			<Card>
				<CardHeader>
					<div className="flex flex-wrap items-start justify-between gap-3">
						<div>
							<CardTitle>{tree?.library.name ?? "Library workspace"}</CardTitle>
							<CardDescription>
								Browse the current tree, create new nodes, and select an item to
								edit it in the inspector.
							</CardDescription>
						</div>
						<Button onClick={onRefresh} size="sm" variant="outline">
							<RefreshCw className="size-4" />
							Refresh
						</Button>
					</div>
				</CardHeader>
				<CardContent className="space-y-5">
					{treeState === "loading" ? (
						<p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
							Loading bookmark tree...
						</p>
					) : null}
					{treeState === "error" ? (
						<p className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
							{treeError ?? "The bookmark tree could not be loaded."}
						</p>
					) : null}
					{treeState === "empty" ? (
						<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
							Create your first library to start managing bookmarks here.
						</p>
					) : null}
					{tree && treeState === "ready" ? (
						<>
							<form
								className="grid gap-3 rounded-xl border border-border/70 bg-muted/20 p-4"
								onSubmit={(event) => {
									event.preventDefault();
									if (!createParentId) {
										return;
									}
									onCreateNode({
										parentId: createParentId,
										nodeType: createNodeType,
										title:
											createNodeTitle.trim() ||
											defaultNodeTitle(createNodeType),
										url:
											createNodeType === "bookmark"
												? createNodeUrl.trim() || "https://example.com"
												: undefined,
										sortKey: "manual",
									});
								}}
							>
								<div className="flex items-center gap-2">
									<FolderTree className="size-4 text-primary" />
									<p className="font-medium text-sm">Create a node</p>
								</div>
								<div className="grid gap-3 lg:grid-cols-[12rem_minmax(0,1fr)]">
									<Field>
										<FieldLabel htmlFor="libraries-create-node-type">
											Node type
										</FieldLabel>
										<FieldContent>
											<Select
												onValueChange={(value) =>
													setCreateNodeType(value as AppCoreBookmarkNodeType)
												}
												value={createNodeType}
											>
												<SelectTrigger id="libraries-create-node-type">
													<SelectValue placeholder="Select a node type" />
												</SelectTrigger>
												<SelectContent>
													<SelectItem value="bookmark">Bookmark</SelectItem>
													<SelectItem value="folder">Folder</SelectItem>
													<SelectItem value="separator">Separator</SelectItem>
												</SelectContent>
											</Select>
										</FieldContent>
									</Field>
									<Field>
										<FieldLabel htmlFor="libraries-create-node-title">
											Title
										</FieldLabel>
										<FieldContent>
											<Input
												id="libraries-create-node-title"
												placeholder={defaultNodeTitle(createNodeType)}
												value={createNodeTitle}
												onChange={(event) =>
													setCreateNodeTitle(event.target.value)
												}
											/>
										</FieldContent>
									</Field>
								</div>
								{createNodeType === "bookmark" ? (
									<Field>
										<FieldLabel htmlFor="libraries-create-node-url">
											URL
										</FieldLabel>
										<FieldContent>
											<Input
												id="libraries-create-node-url"
												placeholder="https://example.com"
												value={createNodeUrl}
												onChange={(event) =>
													setCreateNodeUrl(event.target.value)
												}
											/>
										</FieldContent>
									</Field>
								) : null}
								<Button disabled={busy || !createParentId} type="submit">
									<Plus className="size-4" />
									Create node
								</Button>
							</form>
							<div className="space-y-2">
								{treeItems.map((item) => (
									<TreeNodeRow
										depth={0}
										item={item}
										key={item.node.id}
										onSelectNode={onSelectNode}
										selectedNodeId={selectedNode?.id ?? null}
									/>
								))}
							</div>
						</>
					) : null}
				</CardContent>
			</Card>
			<Card>
				<CardHeader>
					<CardTitle>Inspector</CardTitle>
					<CardDescription>
						Edit the selected node, move it, delete it, or restore it if it has
						already been soft-deleted.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-5">
					{selectedNode ? (
						<>
							<div className="flex flex-wrap items-center gap-2">
								<NodeTypeBadge nodeType={selectedNode.nodeType} />
								{selectedNode.isDeleted ? (
									<Badge variant="destructive">Deleted</Badge>
								) : null}
							</div>
							<form
								className="space-y-4"
								onSubmit={(event) => {
									event.preventDefault();
									onUpdateNode(selectedNode.id, {
										title: editTitle.trim() || selectedNode.title,
										url:
											selectedNode.nodeType === "bookmark"
												? editUrl.trim() || selectedNode.url || ""
												: undefined,
										sortKey: editSortKey.trim() || selectedNode.sortKey,
									});
								}}
							>
								<FieldSet>
									<Field>
										<FieldLabel htmlFor="libraries-edit-node-title">
											Title
										</FieldLabel>
										<FieldContent>
											<Input
												disabled={busy || selectedNode.isDeleted}
												id="libraries-edit-node-title"
												value={editTitle}
												onChange={(event) => setEditTitle(event.target.value)}
											/>
										</FieldContent>
									</Field>
									{selectedNode.nodeType === "bookmark" ? (
										<Field>
											<FieldLabel htmlFor="libraries-edit-node-url">
												URL
											</FieldLabel>
											<FieldContent>
												<Input
													disabled={busy || selectedNode.isDeleted}
													id="libraries-edit-node-url"
													value={editUrl}
													onChange={(event) => setEditUrl(event.target.value)}
												/>
											</FieldContent>
										</Field>
									) : null}
									<Field>
										<FieldLabel htmlFor="libraries-edit-node-sort-key">
											Sort key
										</FieldLabel>
										<FieldContent>
											<Input
												disabled={busy || selectedNode.isDeleted}
												id="libraries-edit-node-sort-key"
												value={editSortKey}
												onChange={(event) => setEditSortKey(event.target.value)}
											/>
										</FieldContent>
									</Field>
								</FieldSet>
								<Button disabled={busy || selectedNode.isDeleted} type="submit">
									<Save className="size-4" />
									Save changes
								</Button>
							</form>
							<Separator />
							<form
								className="space-y-4"
								onSubmit={(event) => {
									event.preventDefault();
									if (!moveParentId) {
										return;
									}
									onMoveNode(selectedNode.id, {
										parentId: moveParentId,
										sortKey: moveSortKey.trim() || selectedNode.sortKey,
									});
								}}
							>
								<FieldSet>
									<Field>
										<FieldLabel htmlFor="libraries-move-parent-id">
											Move to folder
										</FieldLabel>
										<FieldContent>
											<Select
												onValueChange={setMoveParentId}
												value={moveParentId}
											>
												<SelectTrigger id="libraries-move-parent-id">
													<SelectValue placeholder="Select a folder" />
												</SelectTrigger>
												<SelectContent>
													{folderOptions
														.filter((folder) => folder.id !== selectedNode.id)
														.map((folder) => (
															<SelectItem key={folder.id} value={folder.id}>
																{folder.title}
															</SelectItem>
														))}
												</SelectContent>
											</Select>
										</FieldContent>
									</Field>
									<Field>
										<FieldLabel htmlFor="libraries-move-sort-key">
											Move sort key
										</FieldLabel>
										<FieldContent>
											<Input
												disabled={busy || selectedNode.isDeleted}
												id="libraries-move-sort-key"
												value={moveSortKey}
												onChange={(event) => setMoveSortKey(event.target.value)}
											/>
											<FieldDescription>
												Server-side validation still owns invalid move
												rejection.
											</FieldDescription>
										</FieldContent>
									</Field>
								</FieldSet>
								<Button
									disabled={busy || selectedNode.isDeleted || !moveParentId}
									type="submit"
									variant="outline"
								>
									<ArrowRightLeft className="size-4" />
									Move node
								</Button>
							</form>
							<Separator />
							<div className="flex flex-wrap gap-3">
								<Button
									disabled={busy || selectedNode.isDeleted}
									onClick={() => onDeleteNode(selectedNode.id, false)}
									variant="destructive"
								>
									<Trash2 className="size-4" />
									Delete
								</Button>
								{selectedNode.nodeType === "folder" ? (
									<Button
										disabled={busy || selectedNode.isDeleted}
										onClick={() => onDeleteNode(selectedNode.id, true)}
										variant="outline"
									>
										<Trash2 className="size-4" />
										Delete recursively
									</Button>
								) : null}
								<Button
									disabled={busy || !selectedNode.isDeleted}
									onClick={() => onRestoreNode(selectedNode.id)}
									variant="secondary"
								>
									<RotateCcw className="size-4" />
									Restore node
								</Button>
							</div>
						</>
					) : (
						<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
							Select a node to inspect it.
						</p>
					)}
				</CardContent>
			</Card>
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

function NodeTypeBadge({ nodeType }: { nodeType: AppCoreBookmarkNodeType }) {
	return <Badge variant="outline">{nodeType}</Badge>;
}

function TreeNodeRow({
	depth,
	item,
	onSelectNode,
	selectedNodeId,
}: {
	depth: number;
	item: BookmarkTreeItem;
	onSelectNode: (nodeId: string) => void;
	selectedNodeId: string | null;
}) {
	const active = item.node.id === selectedNodeId;

	return (
		<div className="space-y-1">
			<Button
				className={cn("h-auto w-full justify-start gap-3 px-3 py-2 text-left")}
				onClick={() => onSelectNode(item.node.id)}
				style={{ paddingInlineStart: `${depth * 0.9 + 0.9}rem` }}
				variant={active ? "secondary" : "ghost"}
			>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="truncate font-medium">
						{item.node.title || item.node.nodeType}
					</span>
					<span className="truncate text-xs text-muted-foreground">
						{item.node.nodeType === "bookmark"
							? (item.node.url ?? "No URL")
							: `${item.children.length} child node(s)`}
					</span>
				</span>
				{item.node.isDeleted ? (
					<Badge variant="destructive">Deleted</Badge>
				) : null}
			</Button>
			{item.children.map((child) => (
				<TreeNodeRow
					depth={depth + 1}
					item={child}
					key={child.node.id}
					onSelectNode={onSelectNode}
					selectedNodeId={selectedNodeId}
				/>
			))}
		</div>
	);
}
