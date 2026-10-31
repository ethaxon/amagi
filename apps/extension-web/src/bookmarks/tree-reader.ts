import type { StorageArea } from "@ethaxon/amagi-app-core/storage";
import {
	type BookmarkAnchor,
	BookmarkAnchorKind,
	type BookmarkSubtreeSnapshot,
	type BookmarkTreeScope,
	type BookmarkTreeSnapshot,
	type LocalNodeSnapshot,
	LocalNodeType,
} from "@ethaxon/amagi-app-core/sync";
import { bookmarkCapabilities, supportsSeparators } from "./capabilities";
import { isManaged, nativeWriteConstraints } from "./node-metadata";
import { BookmarkUrlProjections } from "./url-projection";
import {
	anchorNotFound,
	BookmarkTreeAccessError,
	requireBookmarks,
	type WebExtensionBookmarkNode,
	type WebExtensionBookmarksApi,
	type WebExtensionBookmarksApiProvider,
} from "./webextension-api";

async function readBookmarkRoot(
	browser: WebExtensionBookmarksApiProvider,
): Promise<WebExtensionBookmarkNode> {
	const bookmarks = requireBookmarks(browser);
	const [root] = await bookmarks.getTree();
	if (!root) {
		throw new BookmarkTreeAccessError(
			"bookmarks_tree_empty",
			"browser.bookmarks returned an empty tree",
		);
	}
	return root;
}

export async function readBookmarkTree({
	browser,
	storage,
	bindings,
}: {
	browser: WebExtensionBookmarksApiProvider;
	storage: StorageArea;
	bindings: readonly BookmarkTreeScope[];
}): Promise<BookmarkTreeSnapshot> {
	const root = await readBookmarkRoot(browser);
	const byAnchor = new Map<string, BookmarkUrlProjections>();
	for (const binding of bindings) {
		const urls = await BookmarkUrlProjections.load({ storage, binding });
		byAnchor.set(binding.localAnchorExternalId, urls);
	}
	return { rootId: root.id, nodes: snapshotChildren(root, byAnchor) };
}

export async function listBookmarkAnchors(
	browser: WebExtensionBookmarksApiProvider,
): Promise<BookmarkAnchor[]> {
	const capabilities = bookmarkCapabilities(browser);
	const root = await readBookmarkRoot(browser);
	const anchors: BookmarkAnchor[] = [];
	const visit = (
		node: WebExtensionBookmarkNode,
		parentId: string | null,
		managed: boolean,
	): void => {
		if (!node.children) return;
		const rootKind =
			parentId === null
				? BookmarkAnchorKind.Root
				: parentId === root.id
					? topLevelFolderKind(node)
					: BookmarkAnchorKind.Folder;
		const readOnly = managed || isManaged(node);
		anchors.push({
			id: node.id,
			parentId,
			title: node.title ?? "",
			rootKind,
			preferred: parentId === null,
			canWriteDescendants:
				capabilities.canWriteBookmarks &&
				!readOnly &&
				(parentId !== null ||
					node.children.some((child) => child.children && !isManaged(child))),
			canReadChildren: capabilities.canReadBookmarks,
			supportsSeparators: supportsSeparators(browser),
			canWriteChildren:
				capabilities.canWriteBookmarks && parentId !== null && !readOnly,
		});
		for (const child of node.children) visit(child, node.id, readOnly);
	};
	visit(root, null, false);
	return anchors;
}

export async function readBookmarkSubtree(options: {
	urls?: BookmarkUrlProjections;
	browser: WebExtensionBookmarksApiProvider;
	localAnchorExternalId: string;
}): Promise<BookmarkSubtreeSnapshot> {
	const anchor = await readBookmarkNodeById(
		requireBookmarks(options.browser),
		options.localAnchorExternalId,
	);
	if (!anchor?.children) throw anchorNotFound();
	const { urls } = options;
	const nodes = snapshotChildren(
		anchor,
		urls && new Map([[options.localAnchorExternalId, urls]]),
	);
	await urls?.prune();
	return { nodes, writeConstraints: nativeWriteConstraints(anchor) };
}

function snapshotChildren(
	anchor: WebExtensionBookmarkNode | null | undefined,
	byAnchor?: ReadonlyMap<string, BookmarkUrlProjections>,
): LocalNodeSnapshot[] {
	if (!anchor?.children) {
		throw anchorNotFound();
	}
	const snapshots: LocalNodeSnapshot[] = [];
	const visit = (
		parent: WebExtensionBookmarkNode,
		inherited?: BookmarkUrlProjections,
	): void => {
		const urls = byAnchor?.get(parent.id) ?? inherited;
		for (const [index, node] of (parent.children ?? []).entries()) {
			if (node.type === "folder" && !node.children) throw anchorNotFound();
			const nodeType = node.children
				? LocalNodeType.Folder
				: // Firefox gives separators a placeholder URL.
					node.type === "separator" || !node.url
					? LocalNodeType.Separator
					: LocalNodeType.Bookmark;
			snapshots.push({
				clientExternalId: node.id,
				parentClientExternalId: parent.id,
				nodeType,
				title: node.title ?? "",
				url:
					nodeType === LocalNodeType.Bookmark
						? (urls?.originalUrl(node) ?? node.url ?? null)
						: null,
				index,
			});
			visit(node, urls);
		}
	};
	visit(anchor);
	return snapshots;
}

async function readBookmarkNodeById(
	bookmarks: WebExtensionBookmarksApi,
	id: string,
): Promise<WebExtensionBookmarkNode | null> {
	if (!id) {
		return null;
	}
	if (typeof bookmarks.getSubTree === "function") {
		try {
			const [subtree] = await bookmarks.getSubTree(id);
			if (subtree) {
				return subtree;
			}
		} catch {
			// Fall back to getTree() if getSubTree fails or is unstubbed in a test harness.
		}
	}
	const [root] = await bookmarks.getTree();
	return findBrowserNode(root, id);
}

function findBrowserNode(
	node: WebExtensionBookmarkNode | undefined,
	id: string,
): WebExtensionBookmarkNode | null {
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

function topLevelFolderKind(
	node: WebExtensionBookmarkNode,
): BookmarkAnchorKind {
	switch (node.folderType) {
		case "bookmarks-bar":
			return BookmarkAnchorKind.Toolbar;
		case "other":
			return BookmarkAnchorKind.Other;
		case "mobile":
			return BookmarkAnchorKind.Mobile;
		case undefined:
			// Legacy Chromium and Firefox expose their built-in folders by ID.
			switch (node.id) {
				case "1":
				case "toolbar_____":
					return BookmarkAnchorKind.Toolbar;
				case "2":
				case "menu________":
				case "unfiled_____":
					return BookmarkAnchorKind.Other;
				case "3":
				case "mobile______":
					return BookmarkAnchorKind.Mobile;
			}
	}
	return BookmarkAnchorKind.Folder;
}
