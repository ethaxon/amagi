import { useState } from "react";

import { Button, Card, cn, Field, Input, Select } from "./primitives";
import type {
	BookmarkCreateNodeInput,
	BookmarkManagerLayout,
	BookmarkManagerProps,
	BookmarkMoveNodeInput,
	BookmarkNodeType,
	BookmarkNodeViewModel,
	BookmarkTreeItem,
	BookmarkTreeViewModel,
	BookmarkUpdateNodeInput,
} from "./types";

const DEFAULT_SORT_KEY = "manual";
type DeleteMode = "single" | "recursive";

export function toBookmarkTreeItems(
	tree: BookmarkTreeViewModel,
): BookmarkTreeItem[] {
	const byParent = new Map<string, BookmarkNodeViewModel[]>();
	for (const node of tree.nodes) {
		const parentKey = node.parentId ?? "__root__";
		const siblings = byParent.get(parentKey) ?? [];
		siblings.push(node);
		byParent.set(parentKey, siblings);
	}
	for (const siblings of byParent.values()) {
		siblings.sort((left, right) => left.sortKey.localeCompare(right.sortKey));
	}

	const build = (node: BookmarkNodeViewModel): BookmarkTreeItem => ({
		node,
		children: (byParent.get(node.id) ?? []).map(build),
	});

	return (byParent.get("__root__") ?? []).map(build);
}

export function buildCreateNodeDraft(
	parentId: string,
	nodeType: BookmarkNodeType,
	title: string,
	url?: string,
): BookmarkCreateNodeInput {
	const draft: BookmarkCreateNodeInput = {
		parentId,
		nodeType,
		title: title.trim() || defaultTitle(nodeType),
		sortKey: DEFAULT_SORT_KEY,
	};
	if (nodeType === "bookmark") {
		draft.url = url?.trim() || "https://example.com";
	}
	return draft;
}

export function buildUpdateNodeDraft(
	node: BookmarkNodeViewModel,
	formData: FormData,
): BookmarkUpdateNodeInput {
	const title = String(formData.get("title") ?? "").trim();
	const url = String(formData.get("url") ?? "").trim();
	const sortKey = String(formData.get("sortKey") ?? "").trim();
	return {
		title: title || node.title,
		url: node.nodeType === "bookmark" ? url || (node.url ?? "") : undefined,
		sortKey: sortKey || node.sortKey,
	};
}

export function buildMoveNodeDraft(formData: FormData): BookmarkMoveNodeInput {
	const parentId = String(formData.get("parentId") ?? "");
	const sortKey = String(formData.get("moveSortKey") ?? "").trim();
	return {
		parentId,
		sortKey: sortKey || DEFAULT_SORT_KEY,
	};
}

export function buildDeleteRequest(
	node: BookmarkNodeViewModel,
	mode: DeleteMode,
): { nodeId: string; recursive: boolean } {
	return {
		nodeId: node.id,
		recursive: node.nodeType === "folder" && mode === "recursive",
	};
}

export function BookmarkManager({
	state,
	layout = "desktop",
	tree,
	selectedNodeId,
	errorMessage,
	className,
	readOnly = false,
	onRefresh,
	onSelectNode,
	onCreateNode,
	onUpdateNode,
	onMoveNode,
	onDeleteNode,
	onRestoreNode,
}: BookmarkManagerProps) {
	const rootClassName = [
		"amagi-bookmark-ui",
		`amagi-bookmark-ui--${layout}`,
		"grid gap-4 text-sm text-slate-900",
		layoutClass(layout),
		className,
	]
		.filter(Boolean)
		.join(" ");

	if (state === "loading") {
		return (
			<section className={rootClassName} data-state="loading">
				<Card title="Bookmarks">
					<p className="rounded-md border border-slate-200 px-3 py-2 text-slate-600">
						Loading bookmarks...
					</p>
				</Card>
			</section>
		);
	}

	if (state === "error") {
		return (
			<section className={rootClassName} data-state="error">
				<Card title="Bookmarks">
					<p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">
						{errorMessage ?? "Bookmarks could not be loaded."}
					</p>
					<Button onClick={onRefresh}>Retry</Button>
				</Card>
			</section>
		);
	}

	if (state === "empty" || !tree || tree.nodes.length === 0) {
		return (
			<section className={rootClassName} data-state="empty">
				<Card title="Bookmarks">
					<p className="rounded-md border border-dashed border-slate-300 px-3 py-2 text-slate-600">
						No bookmark library is available.
					</p>
					<Button onClick={onRefresh}>Refresh</Button>
				</Card>
			</section>
		);
	}

	const items = toBookmarkTreeItems(tree);
	const selectedNode =
		tree.nodes.find((node) => node.id === selectedNodeId) ??
		firstLiveNode(tree.nodes);
	const folderOptions = tree.nodes.filter(
		(node) => node.nodeType === "folder" && !node.isDeleted,
	);
	const createParentId =
		selectedNode?.nodeType === "folder"
			? selectedNode.id
			: (selectedNode?.parentId ?? folderOptions[0]?.id ?? "");

	return (
		<section className={rootClassName} data-state="ready">
			<Card title={tree.library.name}>
				<Button onClick={onRefresh}>Refresh</Button>
				{readOnly ? null : (
					<CreateNodeForm
						parentId={createParentId}
						onCreateNode={onCreateNode}
					/>
				)}
				<ol className="mt-3 grid gap-1">
					{items.map((item) => (
						<TreeNode
							key={item.node.id}
							item={item}
							depth={0}
							selectedNodeId={selectedNode?.id ?? null}
							onSelectNode={onSelectNode}
						/>
					))}
				</ol>
			</Card>
			<Card title="Details">
				{selectedNode ? (
					<NodeEditor
						node={selectedNode}
						folderOptions={folderOptions}
						readOnly={readOnly}
						onUpdateNode={onUpdateNode}
						onMoveNode={onMoveNode}
						onDeleteNode={onDeleteNode}
						onRestoreNode={onRestoreNode}
					/>
				) : (
					<p className="rounded-md border border-slate-200 px-3 py-2 text-slate-600">
						Select a node.
					</p>
				)}
			</Card>
		</section>
	);
}

function CreateNodeForm({
	parentId,
	onCreateNode,
}: {
	parentId: string;
	onCreateNode?: (input: BookmarkCreateNodeInput) => void;
}) {
	return (
		<form
			className="mt-3 grid gap-2 rounded-md border border-slate-200 p-3"
			onSubmit={(event) => {
				event.preventDefault();
				if (!parentId) {
					return;
				}
				const formData = new FormData(event.currentTarget);
				onCreateNode?.(
					buildCreateNodeDraft(
						parentId,
						String(formData.get("nodeType") ?? "bookmark") as BookmarkNodeType,
						String(formData.get("title") ?? ""),
						String(formData.get("url") ?? ""),
					),
				);
			}}
		>
			<div className="grid gap-2 md:grid-cols-[9rem_1fr]">
				<Field label="Type">
					<Select name="nodeType" defaultValue="bookmark">
						<option value="bookmark">Bookmark</option>
						<option value="folder">Folder</option>
						<option value="separator">Separator</option>
					</Select>
				</Field>
				<Field label="Title">
					<Input name="title" placeholder="New bookmark" />
				</Field>
			</div>
			<Field label="URL">
				<Input name="url" placeholder="https://example.com" />
			</Field>
			<Button type="submit" disabled={!parentId}>
				Create
			</Button>
		</form>
	);
}

function TreeNode({
	item,
	depth,
	selectedNodeId,
	onSelectNode,
}: {
	item: BookmarkTreeItem;
	depth: number;
	selectedNodeId: string | null;
	onSelectNode?: (nodeId: string) => void;
}) {
	const { node, children } = item;
	const isSelected = node.id === selectedNodeId;
	return (
		<li>
			<button
				type="button"
				className={cn(
					"grid w-full grid-cols-[1.5rem_1fr_auto] items-center gap-2 rounded-md border px-2 py-1.5 text-left",
					isSelected
						? "border-sky-300 bg-sky-50"
						: "border-transparent hover:border-slate-200",
					node.isDeleted ? "text-slate-400 line-through" : "text-slate-900",
				)}
				style={{ paddingInlineStart: `${0.5 + depth * 0.75}rem` }}
				onClick={() => onSelectNode?.(node.id)}
			>
				<span aria-hidden="true">{nodeIcon(node.nodeType)}</span>
				<span className="truncate">
					{node.title || defaultTitle(node.nodeType)}
				</span>
				<span className="text-xs text-slate-500">{node.nodeType}</span>
			</button>
			{children.length > 0 ? (
				<ol className="mt-1 grid gap-1">
					{children.map((child) => (
						<TreeNode
							key={child.node.id}
							item={child}
							depth={depth + 1}
							selectedNodeId={selectedNodeId}
							onSelectNode={onSelectNode}
						/>
					))}
				</ol>
			) : null}
		</li>
	);
}

function NodeEditor({
	node,
	folderOptions,
	readOnly,
	onUpdateNode,
	onMoveNode,
	onDeleteNode,
	onRestoreNode,
}: {
	node: BookmarkNodeViewModel;
	folderOptions: BookmarkNodeViewModel[];
	readOnly: boolean;
	onUpdateNode?: (nodeId: string, input: BookmarkUpdateNodeInput) => void;
	onMoveNode?: (nodeId: string, input: BookmarkMoveNodeInput) => void;
	onDeleteNode?: (nodeId: string, recursive: boolean) => void;
	onRestoreNode?: (nodeId: string) => void;
}) {
	const [deleteMode, setDeleteMode] = useState<DeleteMode | null>(null);
	if (readOnly) {
		return (
			<div className="grid gap-2 rounded-md border border-slate-200 p-3">
				<strong>{node.title || defaultTitle(node.nodeType)}</strong>
				<span className="text-slate-600">{node.nodeType}</span>
				{node.url ? <a href={node.url}>{node.url}</a> : null}
			</div>
		);
	}

	return (
		<div className="grid gap-3">
			<form
				className="grid gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					onUpdateNode?.(
						node.id,
						buildUpdateNodeDraft(node, new FormData(event.currentTarget)),
					);
				}}
			>
				<Field label="Title">
					<Input name="title" defaultValue={node.title} />
				</Field>
				{node.nodeType === "bookmark" ? (
					<Field label="URL">
						<Input name="url" defaultValue={node.url ?? ""} />
					</Field>
				) : null}
				<Field label="Sort key">
					<Input name="sortKey" defaultValue={node.sortKey} />
				</Field>
				<Button type="submit">Save</Button>
			</form>
			<form
				className="grid gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					onMoveNode?.(
						node.id,
						buildMoveNodeDraft(new FormData(event.currentTarget)),
					);
				}}
			>
				<Field label="Move to">
					<Select
						name="parentId"
						defaultValue={node.parentId ?? folderOptions[0]?.id}
					>
						{folderOptions
							.filter((folder) => folder.id !== node.id)
							.map((folder) => (
								<option key={folder.id} value={folder.id}>
									{folder.title}
								</option>
							))}
					</Select>
				</Field>
				<Field label="Position">
					<Input name="moveSortKey" defaultValue={node.sortKey} />
				</Field>
				<Button type="submit">Move</Button>
			</form>
			<div className="flex flex-wrap gap-2">
				<Button variant="destructive" onClick={() => setDeleteMode("single")}>
					Review delete
				</Button>
				{node.isDeleted ? (
					<Button onClick={() => onRestoreNode?.(node.id)}>Restore</Button>
				) : null}
			</div>
			{deleteMode ? (
				<div className="grid gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-red-950">
					<strong>Confirm delete</strong>
					<p className="m-0 text-sm">
						{node.nodeType === "folder"
							? "Delete this folder only, or explicitly delete its subtree."
							: "Delete this node."}
					</p>
					<div className="flex flex-wrap gap-2">
						<Button
							variant="destructive"
							onClick={() => {
								const request = buildDeleteRequest(node, "single");
								onDeleteNode?.(request.nodeId, request.recursive);
								setDeleteMode(null);
							}}
						>
							Delete node
						</Button>
						{node.nodeType === "folder" ? (
							<Button
								variant="destructive"
								onClick={() => {
									const request = buildDeleteRequest(node, "recursive");
									onDeleteNode?.(request.nodeId, request.recursive);
									setDeleteMode(null);
								}}
							>
								Delete subtree
							</Button>
						) : null}
						<Button variant="ghost" onClick={() => setDeleteMode(null)}>
							Cancel
						</Button>
					</div>
				</div>
			) : null}
		</div>
	);
}

function firstLiveNode(
	nodes: BookmarkNodeViewModel[],
): BookmarkNodeViewModel | undefined {
	return nodes.find((node) => !node.isDeleted) ?? nodes[0];
}

function layoutClass(layout: BookmarkManagerLayout): string {
	switch (layout) {
		case "desktop":
			return "md:grid-cols-[minmax(18rem,1fr)_minmax(18rem,24rem)]";
		case "mobile":
			return "grid-cols-1";
		case "extension-panel":
			return "grid-cols-1 text-[13px]";
	}
}

function nodeIcon(nodeType: BookmarkNodeType): string {
	switch (nodeType) {
		case "folder":
			return "F";
		case "bookmark":
			return "B";
		case "separator":
			return "-";
	}
}

function defaultTitle(nodeType: BookmarkNodeType): string {
	switch (nodeType) {
		case "folder":
			return "Untitled folder";
		case "bookmark":
			return "Untitled bookmark";
		case "separator":
			return "Separator";
	}
}
