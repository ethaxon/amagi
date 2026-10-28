import { scopeBookmarkSelection } from "@ethaxon/amagi-app-core/bookmarks/representation";
import type { StorageArea } from "@ethaxon/amagi-app-core/storage";
import type {
	LocalApplyOp,
	LocalApplyOptions,
	LocalApplyResult,
	LocalBookmarkAdapter,
	LocalBookmarkAnchor,
	LocalNodeSnapshot,
} from "@ethaxon/amagi-app-core/sync";
import {
	LocalApplyError,
	LocalApplyOpKind,
	LocalBookmarkAnchorKind,
	LocalNodeType,
	orderLocalOperations,
	SyncDomainError,
	SyncErrorCode,
} from "@ethaxon/amagi-app-core/sync";
import type { BookmarkAccess, BrowserBookmarkNode } from "./api";
import { bookmarkCapabilities } from "./capabilities";
import { BookmarkUrlProjections } from "./url-projection";

export class BookmarkAdapterError extends Error {
	public readonly code: string;

	public constructor(code: string, message: string) {
		super(message);
		this.name = "BookmarkAdapterError";
		this.code = code;
	}
}

export async function loadBrowserBookmarkRoot(
	browser: BookmarkAccess,
): Promise<BrowserBookmarkNode> {
	const bookmarks = requireBookmarks(browser);
	const [root] = await bookmarks.getTree();
	if (!root) {
		throw new BookmarkAdapterError(
			"bookmarks_tree_empty",
			"browser.bookmarks returned an empty tree",
		);
	}
	return root;
}

function supportsSeparators(browser: BookmarkAccess) {
	return browser.bookmarks?.BookmarkTreeNodeType?.SEPARATOR !== undefined;
}

export function createBookmarkAdapter(options: {
	browser: BookmarkAccess;
	storage: StorageArea;
}): LocalBookmarkAdapter {
	const { browser, storage } = options;
	return {
		scopeSelection(selection) {
			return scopeBookmarkSelection({
				selection,
				supportsSeparators: supportsSeparators(browser),
			});
		},
		async loadBookmarkTree({ bindings }) {
			const root = await loadBrowserBookmarkRoot(browser);
			const byAnchor = new Map<string, BookmarkUrlProjections>();
			for (const binding of bindings) {
				const urls = await BookmarkUrlProjections.load({ storage, binding });
				byAnchor.set(binding.localAnchorExternalId, urls);
			}
			return { rootId: root.id, nodes: snapshotChildren(root, byAnchor) };
		},
		async loadSubtree(binding) {
			const urls = await BookmarkUrlProjections.load({ storage, binding });
			return extractLocalSubtree({
				browser,
				localAnchorExternalId: binding.localAnchorExternalId,
				urls,
			});
		},
		async applyLocalPlan({ binding, ...planOptions }) {
			const urls = await BookmarkUrlProjections.load({ storage, binding });
			return applyLocalPlan({
				browser,
				urls,
				localAnchorExternalId: binding.localAnchorExternalId,
				...planOptions,
			});
		},
	};
}

export async function listLocalBookmarkAnchors(
	browser: BookmarkAccess,
	options?: { root?: BrowserBookmarkNode },
): Promise<LocalBookmarkAnchor[]> {
	const capabilities = bookmarkCapabilities(browser);
	const root = options?.root ?? (await loadBrowserBookmarkRoot(browser));
	const anchors: LocalBookmarkAnchor[] = [];
	const visit = (
		node: BrowserBookmarkNode,
		parentId: string | null,
		managed: boolean,
	): void => {
		if (!node.children) return;
		const rootKind =
			parentId === null
				? LocalBookmarkAnchorKind.Root
				: parentId === root.id
					? topLevelFolderKind(node)
					: LocalBookmarkAnchorKind.Folder;
		const readOnly =
			managed ||
			node.unmodifiable !== undefined ||
			node.folderType === "managed";
		anchors.push({
			id: node.id,
			parentId,
			title: node.title ?? "",
			rootKind,
			preferred: rootKind === LocalBookmarkAnchorKind.Toolbar,
			canReadChildren: capabilities.canReadBookmarks,
			canWriteChildren:
				capabilities.canWriteBookmarks && parentId !== null && !readOnly,
		});
		for (const child of node.children) visit(child, node.id, readOnly);
	};
	visit(root, null, false);
	return anchors;
}

export async function extractLocalSubtree(options: {
	urls?: BookmarkUrlProjections;
	browser: BookmarkAccess;
	localAnchorExternalId: string;
}): Promise<LocalNodeSnapshot[]> {
	const anchor = await loadBrowserNodeById(
		requireBookmarks(options.browser),
		options.localAnchorExternalId,
	);
	const { urls } = options;
	const nodes = snapshotChildren(
		anchor,
		urls && new Map([[options.localAnchorExternalId, urls]]),
	);
	await urls?.prune();
	return nodes;
}

function snapshotChildren(
	anchor: BrowserBookmarkNode | null | undefined,
	byAnchor?: ReadonlyMap<string, BookmarkUrlProjections>,
): LocalNodeSnapshot[] {
	if (!anchor?.children) {
		throw anchorNotFound();
	}
	const snapshots: LocalNodeSnapshot[] = [];
	const visit = (
		parent: BrowserBookmarkNode,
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

/**
 * Carries out the local half of a merge plan. The whole plan is checked against
 * the browser's current tree first, so a plan that no longer fits writes nothing.
 */
export async function applyLocalPlan(
	options: Omit<LocalApplyOptions, "binding"> & {
		localAnchorExternalId: string;
		browser: BookmarkAccess;
		urls?: BookmarkUrlProjections;
	},
): Promise<LocalApplyResult> {
	const bookmarks = requireBookmarks(options.browser);
	const [root] = await bookmarks.getTree();
	const tree = new LocalTreeIndex(root);
	if (!tree.isFolder(options.localAnchorExternalId)) {
		throw anchorNotFound();
	}
	const completed = (options.completedMappings ?? []).filter((mapping) =>
		tree.has(mapping.clientExternalId),
	);
	const completedServerIds = new Set(
		completed.map((mapping) => mapping.serverNodeId),
	);
	const clientIds = new Map(
		[...(options.knownMappings ?? []), ...completed].map((mapping) => [
			mapping.serverNodeId,
			mapping.clientExternalId,
		]),
	);
	for (const op of options.ops) {
		if (op.kind !== LocalApplyOpKind.Create && op.clientExternalId) {
			clientIds.set(op.serverNodeId, op.clientExternalId);
		}
	}
	const ops = orderLocalOperations(options.ops).filter(
		(op) =>
			op.kind !== LocalApplyOpKind.Create ||
			!completedServerIds.has(op.serverNodeId),
	);
	const createdIds = new Map(
		completed.map((mapping) => [
			mapping.serverNodeId,
			mapping.clientExternalId,
		]),
	);
	const resolveParentId = (op: LocalApplyOp): string | undefined =>
		(op.parentServerNodeId
			? createdIds.get(op.parentServerNodeId)
			: undefined) ??
		op.parentClientExternalId ??
		(op.parentServerNodeId
			? clientIds.get(op.parentServerNodeId)
			: options.localAnchorExternalId);

	const foldersToCreate = new Set(
		ops
			.filter(
				(op) =>
					op.kind === LocalApplyOpKind.Create &&
					op.nodeType === LocalNodeType.Folder,
			)
			.map((op) => op.serverNodeId),
	);
	for (const op of ops) {
		if (
			op.kind === LocalApplyOpKind.Create &&
			op.nodeType === LocalNodeType.Separator &&
			!supportsSeparators(options.browser)
		) {
			throw invalidPlan(op, "this browser cannot create a separator");
		}
		const isPlaced =
			op.kind === LocalApplyOpKind.Create || op.kind === LocalApplyOpKind.Move;
		const parentId = resolveParentId(op);
		if (
			isPlaced &&
			!(op.parentServerNodeId && foldersToCreate.has(op.parentServerNodeId)) &&
			!(parentId && tree.isFolder(parentId))
		) {
			throw invalidPlan(op, "its folder is not in this browser");
		}
		if (
			(op.kind === LocalApplyOpKind.Update ||
				op.kind === LocalApplyOpKind.Move) &&
			!tree.has(clientIds.get(op.serverNodeId))
		) {
			throw invalidPlan(op, "its bookmark is not in this browser");
		}
	}

	const localCreatedMappings = [...completed];
	async function writeOperations() {
		for (const op of ops) {
			const id = clientIds.get(op.serverNodeId) ?? "";
			const parentId = resolveParentId(op) ?? options.localAnchorExternalId;
			switch (op.kind) {
				case LocalApplyOpKind.Create: {
					const created = await bookmarks.create({
						parentId,
						index: tree.clampIndex({ parentId, index: op.targetIndex }),
						title: op.title,
						...(op.nodeType === LocalNodeType.Bookmark && op.url
							? { url: op.url }
							: {}),
						...(op.nodeType === LocalNodeType.Separator
							? { type: "separator" as const }
							: {}),
					});
					createdIds.set(op.serverNodeId, created.id);
					localCreatedMappings.push({
						serverNodeId: op.serverNodeId,
						clientExternalId: created.id,
					});
					options.urls?.record(created, op.url);
					tree.place({
						id: created.id,
						parentId,
						index: op.targetIndex,
						isFolder: op.nodeType === LocalNodeType.Folder,
					});
					break;
				}
				case LocalApplyOpKind.Update: {
					const updated = await bookmarks.update(id, {
						title: op.title,
						...(op.nodeType === LocalNodeType.Bookmark && op.url
							? { url: op.url }
							: {}),
					});
					options.urls?.record(updated, op.url);
					break;
				}
				case LocalApplyOpKind.Move: {
					const index = tree.clampIndex({
						parentId,
						index: op.targetIndex,
						movingId: id,
					});
					const forward = tree.isBefore({ id, parentId, index });
					const moved = await bookmarks.move(id, { parentId, index });
					// Chrome counts the moving node itself when it moves down its own folder.
					if (forward && moved.index === index - 1) {
						await bookmarks.move(id, { parentId, index: index + 1 });
					}
					tree.place({ id, parentId, index: op.targetIndex });
					break;
				}
				case LocalApplyOpKind.Delete:
					// Gone already with its folder, or in an interrupted run.
					if (tree.has(id)) {
						await (tree.isFolder(id) && bookmarks.removeTree
							? bookmarks.removeTree(id)
							: (bookmarks.remove ?? bookmarks.removeTree)?.call(
									bookmarks,
									id,
								));
						tree.remove(id);
					}
					break;
			}
		}
	}
	try {
		// Persist the successful prefix on interruption, once per batch of native writes.
		await writeOperations().finally(() => options.urls?.flush());
	} catch (error) {
		throw new LocalApplyError({
			message: error instanceof Error ? error.message : String(error),
			localCreatedMappings,
		});
	}
	return { localCreatedMappings };
}

/** Follows the browser's tree through a plan without reading it again per change. */
class LocalTreeIndex {
	private readonly parentIds = new Map<string, string | null>();
	private readonly childIds = new Map<string, string[]>();
	private readonly indexInParent = new Map<string, number>();

	public constructor(root: BrowserBookmarkNode | undefined) {
		const visit = (
			node: BrowserBookmarkNode,
			parentId: string | null,
		): void => {
			this.parentIds.set(node.id, parentId);
			if (node.children) {
				const ids = new Array<string>(node.children.length);
				for (let index = 0; index < node.children.length; index += 1) {
					const child = node.children[index];
					ids[index] = child.id;
					this.indexInParent.set(child.id, index);
					visit(child, node.id);
				}
				this.childIds.set(node.id, ids);
			}
		};
		if (root) {
			visit(root, null);
		}
	}

	public has(id: string | undefined): boolean {
		return id !== undefined && this.parentIds.has(id);
	}

	public isFolder(id: string): boolean {
		return this.childIds.has(id);
	}

	/** Browsers reject an index past the end, which a later change may yet reach. */
	public clampIndex(options: {
		parentId: string;
		index: number;
		movingId?: string;
	}): number {
		const siblings = this.childIds.get(options.parentId);
		if (!siblings) {
			return 0;
		}
		const excludesMoving =
			options.movingId !== undefined &&
			this.parentIds.get(options.movingId) === options.parentId;
		const maxIndex = siblings.length - (excludesMoving ? 1 : 0);
		return Math.max(0, Math.min(options.index, maxIndex));
	}

	public isBefore(options: {
		id: string;
		parentId: string;
		index: number;
	}): boolean {
		if (this.parentIds.get(options.id) !== options.parentId) {
			return false;
		}
		const current = this.indexInParent.get(options.id) ?? -1;
		return current >= 0 && current < options.index;
	}

	public place(options: {
		id: string;
		parentId: string;
		index: number;
		isFolder?: boolean;
	}): void {
		this.detach(options.id);
		const index = this.clampIndex(options);
		let siblings = this.childIds.get(options.parentId);
		if (!siblings) {
			siblings = [];
			this.childIds.set(options.parentId, siblings);
		}
		if (index === siblings.length) {
			siblings.push(options.id);
			this.indexInParent.set(options.id, index);
		} else {
			siblings.splice(index, 0, options.id);
			for (let i = index; i < siblings.length; i += 1) {
				this.indexInParent.set(siblings[i], i);
			}
		}
		this.parentIds.set(options.id, options.parentId);
		if (options.isFolder) {
			this.childIds.set(options.id, []);
		}
	}

	public remove(id: string): void {
		this.detach(id);
		this.deleteSubtree(id);
	}

	private deleteSubtree(id: string): void {
		const children = this.childIds.get(id);
		if (children) {
			for (const childId of children) {
				this.deleteSubtree(childId);
			}
			this.childIds.delete(id);
		}
		this.parentIds.delete(id);
		this.indexInParent.delete(id);
	}

	private detach(id: string): void {
		const parentId = this.parentIds.get(id);
		const siblings = parentId ? this.childIds.get(parentId) : undefined;
		const index = this.indexInParent.get(id);
		if (siblings && index !== undefined && siblings[index] === id) {
			if (index === siblings.length - 1) {
				siblings.pop();
			} else {
				siblings.splice(index, 1);
				for (let i = index; i < siblings.length; i += 1) {
					this.indexInParent.set(siblings[i], i);
				}
			}
		}
		this.indexInParent.delete(id);
	}
}

function anchorNotFound(): SyncDomainError {
	return new SyncDomainError({
		code: SyncErrorCode.LocalAnchorNotFound,
		message: "The linked browser folder no longer exists.",
	});
}

function invalidPlan(op: LocalApplyOp, reason: string): SyncDomainError {
	return new SyncDomainError({
		code: SyncErrorCode.InvalidLocalPlan,
		message: `Nothing was changed in this browser: “${op.title}” cannot be applied because ${reason}.`,
	});
}

function requireBookmarks(
	browser: BookmarkAccess,
): NonNullable<BookmarkAccess["bookmarks"]> {
	const bookmarks = browser.bookmarks;
	if (!bookmarks?.getTree) {
		throw new BookmarkAdapterError(
			"bookmarks_api_unavailable",
			"browser.bookmarks API is unavailable",
		);
	}
	return bookmarks;
}

async function loadBrowserNodeById(
	bookmarks: NonNullable<BookmarkAccess["bookmarks"]>,
	id: string,
): Promise<BrowserBookmarkNode | null> {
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
	node: BrowserBookmarkNode | undefined,
	id: string,
): BrowserBookmarkNode | null {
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
	node: BrowserBookmarkNode,
): LocalBookmarkAnchorKind {
	switch (node.folderType) {
		case "bookmarks-bar":
			return LocalBookmarkAnchorKind.Toolbar;
		case "other":
			return LocalBookmarkAnchorKind.Other;
		case "mobile":
			return LocalBookmarkAnchorKind.Mobile;
		case undefined:
			// Legacy Chromium and Firefox expose their built-in folders by ID.
			switch (node.id) {
				case "1":
				case "toolbar_____":
					return LocalBookmarkAnchorKind.Toolbar;
				case "2":
				case "menu________":
				case "unfiled_____":
					return LocalBookmarkAnchorKind.Other;
				case "3":
				case "mobile______":
					return LocalBookmarkAnchorKind.Mobile;
			}
	}
	return LocalBookmarkAnchorKind.Folder;
}
