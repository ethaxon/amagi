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
	HtmlExportInput,
	HtmlExportSummaryViewModel,
	HtmlImportPreviewInput,
	HtmlImportPreviewViewModel,
	HtmlImportSummaryViewModel,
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
	onPreviewHtmlImport,
	onApplyHtmlImport,
	onExportHtml,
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
			{onPreviewHtmlImport || onExportHtml ? (
				<HtmlTransferPanel
					tree={tree}
					selectedNode={selectedNode}
					folderOptions={folderOptions}
					onPreviewHtmlImport={onPreviewHtmlImport}
					onApplyHtmlImport={onApplyHtmlImport}
					onExportHtml={onExportHtml}
				/>
			) : null}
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

export function buildHtmlImportPreviewInput(options: {
	targetParentId: string;
	mode: "merge_import" | "overwrite_import";
	html: string;
	filename?: string;
	excludePaths?: string;
	excludeTitles?: string;
}): HtmlImportPreviewInput {
	return {
		targetParentId: options.targetParentId,
		mode: options.mode,
		html: options.html,
		filename: options.filename,
		excludeNodeIds: [],
		excludePaths: splitLines(options.excludePaths ?? ""),
		excludeTitles: splitLines(options.excludeTitles ?? ""),
	};
}

export function buildHtmlExportInput(options: {
	rootNodeId: string;
	mode: "merge_export" | "overwrite_export";
	excludePaths?: string;
	excludeTitles?: string;
}): HtmlExportInput {
	return {
		rootNodeId: options.rootNodeId,
		mode: options.mode,
		excludeNodeIds: [],
		excludePaths: splitLines(options.excludePaths ?? ""),
		excludeTitles: splitLines(options.excludeTitles ?? ""),
	};
}

function HtmlTransferPanel({
	tree,
	selectedNode,
	folderOptions,
	onPreviewHtmlImport,
	onApplyHtmlImport,
	onExportHtml,
}: {
	tree: BookmarkTreeViewModel;
	selectedNode?: BookmarkNodeViewModel;
	folderOptions: BookmarkNodeViewModel[];
	onPreviewHtmlImport?: BookmarkManagerProps["onPreviewHtmlImport"];
	onApplyHtmlImport?: BookmarkManagerProps["onApplyHtmlImport"];
	onExportHtml?: BookmarkManagerProps["onExportHtml"];
}) {
	const [importMode, setImportMode] = useState<
		"merge_import" | "overwrite_import"
	>("merge_import");
	const [exportMode, setExportMode] = useState<
		"merge_export" | "overwrite_export"
	>("merge_export");
	const [targetParentId, setTargetParentId] = useState(
		folderOptions[0]?.id ?? "",
	);
	const [rootNodeId, setRootNodeId] = useState(
		selectedNode?.id ?? tree.nodes[0]?.id ?? "",
	);
	const [html, setHtml] = useState("");
	const [filename, setFilename] = useState<string | undefined>();
	const [excludePaths, setExcludePaths] = useState("");
	const [excludeTitles, setExcludeTitles] = useState("");
	const [preview, setPreview] = useState<HtmlImportPreviewViewModel | null>(
		null,
	);
	const [message, setMessage] = useState("");
	const [transferError, setTransferError] = useState("");
	const [activeTransfer, setActiveTransfer] = useState<
		"preview" | "apply" | "export" | null
	>(null);
	const isTransferring = activeTransfer !== null;

	const previewImport = async () => {
		if (!html || !targetParentId || isTransferring || !onPreviewHtmlImport) {
			return;
		}
		setActiveTransfer("preview");
		setTransferError("");
		setMessage("");
		try {
			const nextPreview = await onPreviewHtmlImport(
				buildHtmlImportPreviewInput({
					targetParentId,
					mode: importMode,
					html,
					filename,
					excludePaths,
					excludeTitles,
				}),
			);
			setPreview(nextPreview);
			setMessage("Import preview is ready.");
		} catch (error) {
			setTransferError(toTransferErrorMessage(error));
		} finally {
			setActiveTransfer(null);
		}
	};

	const applyImport = async () => {
		if (!preview || !onApplyHtmlImport || isTransferring) {
			return;
		}
		setActiveTransfer("apply");
		setTransferError("");
		setMessage("");
		try {
			await onApplyHtmlImport(preview.previewId);
			setPreview(null);
			setMessage("Import applied.");
		} catch (error) {
			setTransferError(toTransferErrorMessage(error));
		} finally {
			setActiveTransfer(null);
		}
	};

	const exportHtml = async () => {
		if (!rootNodeId || !onExportHtml || isTransferring) {
			return;
		}
		setActiveTransfer("export");
		setTransferError("");
		setMessage("");
		try {
			const view = await onExportHtml(
				buildHtmlExportInput({
					rootNodeId,
					mode: exportMode,
					excludePaths,
					excludeTitles,
				}),
			);
			downloadHtml(view.filename, view.contentType, view.html);
			setMessage(exportSummaryMessage(view.summary));
		} catch (error) {
			setTransferError(toTransferErrorMessage(error));
		} finally {
			setActiveTransfer(null);
		}
	};

	return (
		<Card title="HTML transfer">
			<div className="grid gap-3">
				{onPreviewHtmlImport ? (
					<div className="grid gap-2 rounded-md border border-slate-200 p-3">
						<Field label="Import file">
							<Input
								accept=".html,text/html"
								type="file"
								onChange={(event) => {
									const file = event.currentTarget.files?.[0];
									if (!file) {
										return;
									}
									setFilename(file.name);
									void file.text().then(setHtml);
								}}
							/>
						</Field>
						<div className="grid gap-2 md:grid-cols-2">
							<Field label="Mode">
								<Select
									value={importMode}
									onChange={(event) =>
										setImportMode(
											event.currentTarget.value as typeof importMode,
										)
									}
								>
									<option value="merge_import">Merge import</option>
									<option value="overwrite_import">Overwrite import</option>
								</Select>
							</Field>
							<Field label="Target">
								<Select
									value={targetParentId}
									onChange={(event) =>
										setTargetParentId(event.currentTarget.value)
									}
								>
									{folderOptions.map((folder) => (
										<option key={folder.id} value={folder.id}>
											{folder.title || defaultTitle("folder")}
										</option>
									))}
								</Select>
							</Field>
						</div>
						<Field label="Exclude paths">
							<Input
								value={excludePaths}
								onChange={(event) => setExcludePaths(event.currentTarget.value)}
							/>
						</Field>
						<Field label="Exclude titles">
							<Input
								value={excludeTitles}
								onChange={(event) =>
									setExcludeTitles(event.currentTarget.value)
								}
							/>
						</Field>
						<div className="flex flex-wrap gap-2">
							<Button
								disabled={!html || !targetParentId || isTransferring}
								onClick={() => void previewImport()}
							>
								{activeTransfer === "preview"
									? "Previewing..."
									: "Preview import"}
							</Button>
							<Button
								disabled={!preview || !onApplyHtmlImport || isTransferring}
								onClick={() => void applyImport()}
							>
								{activeTransfer === "apply" ? "Applying..." : "Apply import"}
							</Button>
						</div>
						{preview ? <ImportSummary summary={preview.summary} /> : null}
					</div>
				) : null}
				{onExportHtml ? (
					<div className="grid gap-2 rounded-md border border-slate-200 p-3">
						<div className="grid gap-2 md:grid-cols-2">
							<Field label="Export root">
								<Select
									value={rootNodeId}
									onChange={(event) => setRootNodeId(event.currentTarget.value)}
								>
									{tree.nodes
										.filter((node) => !node.isDeleted)
										.map((node) => (
											<option key={node.id} value={node.id}>
												{node.title || defaultTitle(node.nodeType)}
											</option>
										))}
								</Select>
							</Field>
							<Field label="Mode">
								<Select
									value={exportMode}
									onChange={(event) =>
										setExportMode(
											event.currentTarget.value as typeof exportMode,
										)
									}
								>
									<option value="merge_export">Merge export</option>
									<option value="overwrite_export">Overwrite export</option>
								</Select>
							</Field>
						</div>
						<Button
							disabled={!rootNodeId || isTransferring}
							onClick={() => void exportHtml()}
						>
							{activeTransfer === "export" ? "Exporting..." : "Export HTML"}
						</Button>
					</div>
				) : null}
				{transferError ? (
					<p className="m-0 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
						{transferError}
					</p>
				) : null}
				{message ? (
					<p className="m-0 text-sm text-slate-600">{message}</p>
				) : null}
			</div>
		</Card>
	);
}

function ImportSummary({ summary }: { summary: HtmlImportSummaryViewModel }) {
	return (
		<p className="m-0 text-sm text-slate-600">
			Folders {summary.foldersCreated}, bookmarks {summary.bookmarksCreated},
			updated {summary.nodesUpdated}, deleted {summary.nodesDeleted}, excluded{" "}
			{summary.excludedSubtrees}.
		</p>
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

function splitLines(value: string): string[] {
	return value
		.split(/[\n,]/)
		.map((item) => item.trim())
		.filter(Boolean);
}

function downloadHtml(filename: string, contentType: string, html: string) {
	const blob = new Blob([html], { type: contentType });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = filename || "amagi-bookmarks.html";
	anchor.click();
	URL.revokeObjectURL(url);
}

function exportSummaryMessage(summary: HtmlExportSummaryViewModel): string {
	return `Exported ${summary.foldersExported} folders and ${summary.bookmarksExported} bookmarks.`;
}

export function toTransferErrorMessage(error: unknown): string {
	if (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		typeof error.code === "string" &&
		"message" in error &&
		typeof error.message === "string"
	) {
		return `${error.code}: ${error.message}`;
	}
	if (error instanceof Error) {
		return error.message;
	}
	return String(error);
}
