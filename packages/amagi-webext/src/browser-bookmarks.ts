import type {
	BookmarkTransferMode,
	BookmarkTransferNode,
	BookmarkTransferSelector,
	BookmarkTransferSummary,
	BrowserBookmarkRootKind,
	BrowserBookmarkTargetView,
	LocalApplyCreatedMapping,
	LocalApplyOp,
	LocalBookmarkNode,
	SyncAdapter,
} from "@ethaxon/amagi-sync-client";
import {
	BookmarkTransferMode as BookmarkTransferModeDomain,
	BrowserBookmarkRootKind as BrowserBookmarkRootKindDomain,
	countTransferNodes,
	createEmptyTransferSummary,
	dedupeTransferSiblings,
	filterTransferTree,
	LocalNodeType,
	normalizeTransferTitle,
	normalizeTransferUrl,
	validateTransferSelector,
} from "@ethaxon/amagi-sync-client";

import { detectWebExtCapabilities } from "./capabilities";
import type { BrowserBookmarkNodeLike, BrowserLike } from "./types";

export class WebExtBookmarkTransferError extends Error {
	public readonly code: string;

	public constructor(code: string, message: string) {
		super(message);
		this.name = "WebExtBookmarkTransferError";
		this.code = code;
	}
}

export interface LoadBrowserBookmarkSubtreeOptions {
	browser: BrowserLike;
	selector: Pick<
		BookmarkTransferSelector,
		"browserFolderId" | "browserFolderPath" | "excludePaths" | "excludeTitles"
	>;
}

export interface BrowserTransferPreviewOptions {
	browser: BrowserLike;
	mode: Extract<BookmarkTransferMode, "merge_export" | "overwrite_export">;
	target: BrowserBookmarkTargetView;
	nodes: BookmarkTransferNode[];
	selector: BookmarkTransferSelector;
}

export interface BrowserTransferApplyOptions
	extends BrowserTransferPreviewOptions {
	confirm: boolean;
}

export function createWebExtBookmarkAdapter(options: {
	browser: BrowserLike;
}): SyncAdapter {
	return {
		async getCapabilities() {
			const capabilities = await detectWebExtCapabilities(options.browser);
			return {
				canReadBookmarks: capabilities.canReadBookmarks,
				canWriteBookmarks: capabilities.canWriteBookmarks,
			};
		},
		async loadTree() {
			const [root] = (await options.browser.bookmarks?.getTree?.()) ?? [];
			if (!root) {
				return [];
			}
			return (root.children ?? []).map((node, index) =>
				toLocalNode(node, null, index),
			);
		},
		async applyLocalPlan(plan: LocalApplyOp[]) {
			const createdMappings: LocalApplyCreatedMapping[] = [];
			for (const op of plan) {
				const createdMapping = await applyOp(options.browser, op);
				if (createdMapping) {
					createdMappings.push(createdMapping);
				}
			}
			return { createdMappings };
		},
	};
}

function toLocalNode(
	node: BrowserBookmarkNodeLike,
	parentClientExternalId: string | null,
	index: number,
): LocalBookmarkNode {
	const children = node.children?.map((child, childIndex) =>
		toLocalNode(child, node.id, childIndex),
	);
	return {
		clientExternalId: node.id,
		parentClientExternalId,
		nodeType: children ? "folder" : node.url ? "bookmark" : "separator",
		title: node.title ?? "",
		url: node.url ?? null,
		sortKey: String(node.index ?? index),
		...(children ? { children } : {}),
	};
}

async function applyOp(
	browserLike: BrowserLike,
	op: LocalApplyOp,
): Promise<LocalApplyCreatedMapping | null> {
	const bookmarks = browserLike.bookmarks;
	if (!bookmarks) {
		throw new Error("browser.bookmarks API is unavailable");
	}
	switch (op.kind) {
		case "create":
			return bookmarks
				.create({
					parentId: op.parentClientExternalId ?? undefined,
					index: toIndex(op.sortKey),
					title: op.title,
					...(op.nodeType === "bookmark" && op.url ? { url: op.url } : {}),
				})
				.then((node) => ({
					serverNodeId: op.serverNodeId,
					clientExternalId: node.id,
				}));
		case "update":
			await bookmarks.update(op.clientExternalId, {
				title: op.title,
				url: op.url ?? undefined,
			});
			return null;
		case "move":
			await bookmarks.move(op.clientExternalId, {
				parentId: op.parentClientExternalId ?? undefined,
				index: toIndex(op.sortKey),
			});
			return null;
		case "delete":
			if (bookmarks.removeTree) {
				await bookmarks.removeTree(op.clientExternalId);
				return null;
			}
			if (bookmarks.remove) {
				await bookmarks.remove(op.clientExternalId);
				return null;
			}
			throw new Error("browser.bookmarks remove APIs are unavailable");
	}
}

function toIndex(sortKey: string | null): number | undefined {
	if (sortKey === null) {
		return undefined;
	}
	const parsed = Number.parseInt(sortKey, 10);
	return Number.isFinite(parsed) ? parsed : undefined;
}

export async function discoverBrowserBookmarkTargets(
	browserLike: BrowserLike,
): Promise<BrowserBookmarkTargetView[]> {
	const bookmarks = requireBookmarks(browserLike);
	const capabilities = await detectWebExtCapabilities(browserLike);
	const [root] = await bookmarks.getTree();
	if (!root) {
		throw new WebExtBookmarkTransferError(
			"bookmarks_tree_empty",
			"browser.bookmarks returned an empty tree",
		);
	}
	const targets: BrowserBookmarkTargetView[] = [];
	const visit = (node: BrowserBookmarkNodeLike, parentPath: string): void => {
		const hasChildren = Array.isArray(node.children);
		if (!hasChildren) {
			return;
		}
		const parentId = node.parentId ?? null;
		const rootKind = inferRootKind({
			node,
			parentId,
		});
		const title = node.title?.trim() || fallbackTargetTitle(rootKind);
		const path = parentPath ? `${parentPath}/${title}` : title;
		targets.push({
			id: node.id,
			parentId,
			title,
			rootKind,
			path,
			canReadChildren: capabilities.canReadBookmarks,
			canWriteChildren:
				capabilities.canWriteBookmarks &&
				rootKind !== BrowserBookmarkRootKindDomain.Root,
		});
		for (const child of node.children ?? []) {
			visit(child, path);
		}
	};
	visit(root, "");
	return targets;
}

export async function loadBrowserBookmarkSubtree(
	options: LoadBrowserBookmarkSubtreeOptions,
): Promise<BookmarkTransferNode[]> {
	const bookmarks = requireBookmarks(options.browser);
	const [root] = await bookmarks.getTree();
	const source = findBrowserNode(root, options.selector.browserFolderId ?? "");
	if (!source) {
		throw new WebExtBookmarkTransferError(
			"browser_source_not_found",
			"selected browser bookmark source was not found",
		);
	}
	const summary = createEmptyTransferSummary();
	const filtered = filterTransferTree({
		nodes: [toTransferNode(source)],
		excludePaths: options.selector.excludePaths,
		excludeTitles: options.selector.excludeTitles,
		summary,
	});
	return dedupeTransferSiblings(filtered, summary);
}

export async function previewBrowserTransfer(
	options: BrowserTransferPreviewOptions,
): Promise<BookmarkTransferSummary> {
	const summary = createEmptyTransferSummary();
	await applyBrowserTransferPlan({ ...options, summary, dryRun: true });
	return summary;
}

export async function applyBrowserTransfer(
	options: BrowserTransferApplyOptions,
): Promise<BookmarkTransferSummary> {
	if (!options.confirm) {
		throw new WebExtBookmarkTransferError(
			"transfer_confirmation_required",
			"native browser bookmark transfer requires explicit confirmation",
		);
	}
	const summary = createEmptyTransferSummary();
	await applyBrowserTransferPlan({ ...options, summary, dryRun: false });
	return summary;
}

async function applyBrowserTransferPlan(options: {
	browser: BrowserLike;
	mode: Extract<BookmarkTransferMode, "merge_export" | "overwrite_export">;
	target: BrowserBookmarkTargetView;
	nodes: BookmarkTransferNode[];
	selector: BookmarkTransferSelector;
	summary: BookmarkTransferSummary;
	dryRun: boolean;
}): Promise<void> {
	validateTransferSelector({
		direction: "amagi_to_browser",
		selector: options.selector,
		targetCanWriteChildren: options.target.canWriteChildren,
	});
	const bookmarks = requireBookmarks(options.browser);
	const [root] = await bookmarks.getTree();
	const targetNode = findBrowserNode(root, options.target.id);
	if (!targetNode?.children) {
		throw new WebExtBookmarkTransferError(
			"browser_target_not_found",
			"selected browser bookmark target was not found",
		);
	}
	const filtered = filterTransferTree({
		nodes: options.nodes,
		excludePaths: options.selector.excludePaths,
		excludeTitles: options.selector.excludeTitles,
		summary: options.summary,
	});
	const deduped = dedupeTransferSiblings(filtered, options.summary);
	await mergeIntoBrowserFolder({
		bookmarks,
		parentId: targetNode.id,
		existingChildren: targetNode.children,
		nodes: deduped,
		overwrite: options.mode === BookmarkTransferModeDomain.OverwriteExport,
		summary: options.summary,
		dryRun: options.dryRun,
	});
}

async function mergeIntoBrowserFolder(options: {
	bookmarks: NonNullable<BrowserLike["bookmarks"]>;
	parentId: string;
	existingChildren: BrowserBookmarkNodeLike[];
	nodes: BookmarkTransferNode[];
	overwrite: boolean;
	summary: BookmarkTransferSummary;
	dryRun: boolean;
}): Promise<void> {
	const bookmarkByUrl = indexBookmarksByUrl(options.existingChildren);
	const foldersByTitle = indexFoldersByTitle(options.existingChildren);
	const keptChildIds = new Set<string>();
	let index = 0;
	for (const node of options.nodes) {
		if (node.nodeType === LocalNodeType.Separator) {
			options.summary.nodesSkipped += 1;
			options.summary.warnings.push(
				"Browser bookmark APIs do not support portable separators; separator skipped.",
			);
			continue;
		}
		if (node.nodeType === LocalNodeType.Bookmark) {
			const key = normalizeTransferUrl(node.url);
			const existing = key ? bookmarkByUrl.get(key) : undefined;
			if (existing) {
				keptChildIds.add(existing.id);
				options.summary.nodesUpdated += 1;
				if (!options.dryRun) {
					await options.bookmarks.update(existing.id, {
						title: node.title,
						url: node.url ?? undefined,
					});
					await options.bookmarks.move(existing.id, {
						parentId: options.parentId,
						index,
					});
				}
			} else {
				options.summary.bookmarksCreated += 1;
				if (!options.dryRun) {
					const created = await options.bookmarks.create({
						parentId: options.parentId,
						index,
						title: node.title,
						url: node.url ?? undefined,
					});
					keptChildIds.add(created.id);
				}
			}
			index += 1;
			continue;
		}
		const candidates =
			foldersByTitle.get(normalizeTransferTitle(node.title)) ?? [];
		if (candidates.length > 1) {
			options.summary.nodesSkipped += countTransferNodes([node]);
			options.summary.warnings.push(
				`Multiple browser folders named "${node.title}" exist under the same parent; subtree skipped.`,
			);
			continue;
		}
		let folder = candidates[0] ?? null;
		if (folder) {
			keptChildIds.add(folder.id);
			if (!options.dryRun) {
				await options.bookmarks.update(folder.id, { title: node.title });
				await options.bookmarks.move(folder.id, {
					parentId: options.parentId,
					index,
				});
			}
		} else {
			options.summary.foldersCreated += 1;
			if (!options.dryRun) {
				folder = await options.bookmarks.create({
					parentId: options.parentId,
					index,
					title: node.title,
				});
				keptChildIds.add(folder.id);
			} else {
				folder = {
					id: `__amagi_preview_folder_${options.parentId}_${index}`,
					parentId: options.parentId,
					title: node.title,
					children: [],
				};
			}
		}
		await mergeIntoBrowserFolder({
			...options,
			parentId: folder.id,
			existingChildren: folder.children ?? [],
			nodes: node.children,
		});
		index += 1;
	}
	if (options.overwrite) {
		for (const child of options.existingChildren) {
			if (!keptChildIds.has(child.id)) {
				await deleteBrowserSubtree(
					options.bookmarks,
					child,
					options.summary,
					options.dryRun,
				);
			}
		}
	}
}

async function deleteBrowserSubtree(
	bookmarks: NonNullable<BrowserLike["bookmarks"]>,
	node: BrowserBookmarkNodeLike,
	summary: BookmarkTransferSummary,
	dryRun: boolean,
): Promise<void> {
	summary.nodesDeleted += countBrowserNodes(node);
	if (dryRun) {
		return;
	}
	if (node.children && bookmarks.removeTree) {
		await bookmarks.removeTree(node.id);
		return;
	}
	if (bookmarks.remove) {
		await bookmarks.remove(node.id);
		return;
	}
	if (bookmarks.removeTree) {
		await bookmarks.removeTree(node.id);
		return;
	}
	throw new WebExtBookmarkTransferError(
		"bookmarks_remove_unavailable",
		"browser.bookmarks remove APIs are unavailable",
	);
}

function requireBookmarks(
	browserLike: BrowserLike,
): NonNullable<BrowserLike["bookmarks"]> {
	const bookmarks = browserLike.bookmarks;
	if (!bookmarks?.getTree) {
		throw new WebExtBookmarkTransferError(
			"bookmarks_api_unavailable",
			"browser.bookmarks API is unavailable",
		);
	}
	return bookmarks;
}

function findBrowserNode(
	node: BrowserBookmarkNodeLike | undefined,
	id: string,
): BrowserBookmarkNodeLike | null {
	if (!node || !id) {
		return null;
	}
	if (node.id === id) {
		return node;
	}
	for (const child of node.children ?? []) {
		const found = findBrowserNode(child, id);
		if (found) {
			return found;
		}
	}
	return null;
}

function toTransferNode(node: BrowserBookmarkNodeLike): BookmarkTransferNode {
	if (node.children) {
		return {
			nodeType: LocalNodeType.Folder,
			title: node.title ?? "",
			url: null,
			children: node.children.map(toTransferNode),
		};
	}
	if (node.url) {
		return {
			nodeType: LocalNodeType.Bookmark,
			title: node.title ?? "",
			url: node.url,
			children: [],
		};
	}
	return {
		nodeType: LocalNodeType.Separator,
		title: "",
		url: null,
		children: [],
	};
}

function inferRootKind(options: {
	node: BrowserBookmarkNodeLike;
	parentId: string | null;
}): BrowserBookmarkRootKind {
	const id = options.node.id.toLocaleLowerCase();
	const title = (options.node.title ?? "").toLocaleLowerCase();
	if (!options.parentId) {
		return BrowserBookmarkRootKindDomain.Root;
	}
	if (id === "1" || id.includes("toolbar")) {
		return BrowserBookmarkRootKindDomain.Toolbar;
	}
	if (id === "2" || id.includes("unfiled") || id.includes("menu")) {
		return BrowserBookmarkRootKindDomain.Other;
	}
	if (id === "3" || id.includes("mobile")) {
		return BrowserBookmarkRootKindDomain.Mobile;
	}
	if (
		title.includes("toolbar") ||
		title.includes("bookmarks bar") ||
		title.includes("书签工具栏")
	) {
		return BrowserBookmarkRootKindDomain.Toolbar;
	}
	if (
		title.includes("other") ||
		title.includes("unfiled") ||
		title.includes("menu") ||
		title.includes("其他书签")
	) {
		return BrowserBookmarkRootKindDomain.Other;
	}
	if (title.includes("mobile") || title.includes("移动")) {
		return BrowserBookmarkRootKindDomain.Mobile;
	}
	return BrowserBookmarkRootKindDomain.Folder;
}

function fallbackTargetTitle(rootKind: BrowserBookmarkRootKind): string {
	return rootKind === BrowserBookmarkRootKindDomain.Root
		? "Browser Root"
		: "Untitled Folder";
}

function indexBookmarksByUrl(
	nodes: BrowserBookmarkNodeLike[],
): Map<string, BrowserBookmarkNodeLike> {
	const index = new Map<string, BrowserBookmarkNodeLike>();
	for (const node of nodes) {
		if (!node.children && node.url) {
			const key = normalizeTransferUrl(node.url);
			if (key && !index.has(key)) {
				index.set(key, node);
			}
		}
	}
	return index;
}

function indexFoldersByTitle(
	nodes: BrowserBookmarkNodeLike[],
): Map<string, BrowserBookmarkNodeLike[]> {
	const index = new Map<string, BrowserBookmarkNodeLike[]>();
	for (const node of nodes) {
		if (node.children) {
			const key = normalizeTransferTitle(node.title ?? "");
			const folders = index.get(key) ?? [];
			folders.push(node);
			index.set(key, folders);
		}
	}
	return index;
}

function countBrowserNodes(node: BrowserBookmarkNodeLike): number {
	return (
		1 +
		(node.children ?? []).reduce(
			(sum, child) => sum + countBrowserNodes(child),
			0,
		)
	);
}
