import type { AppCoreBookmarkNodeView } from "../../../api-client";
import type { Translate } from "../../../i18n";

export interface FolderRow {
	node: AppCoreBookmarkNodeView;
	depth: number;
	hasChildren: boolean;
	expanded: boolean;
}

const NO_NODES: readonly AppCoreBookmarkNodeView[] = [];

/** Read-only index over one library's flat node list. */
export class BookmarkTree {
	private readonly byId = new Map<string, AppCoreBookmarkNodeView>();
	private readonly byParent = new Map<
		string | null,
		AppCoreBookmarkNodeView[]
	>();
	private readonly liveDescendantCounts = new Map<string, number>();
	private readonly deletedDescendantCounts = new Map<string, number>();

	constructor(nodes: Iterable<AppCoreBookmarkNodeView>) {
		for (const node of nodes) {
			this.byId.set(node.id, node);
			const siblings = this.byParent.get(node.parentId);
			if (siblings) {
				siblings.push(node);
			} else {
				this.byParent.set(node.parentId, [node]);
			}
		}
		for (const siblings of this.byParent.values()) {
			// Sort keys are opaque server strings, so compare code units, not locale.
			siblings.sort(
				(left, right) =>
					compareText(left.sortKey, right.sortKey) ||
					compareText(left.createdAt, right.createdAt),
			);
		}
		const computed = new Set<string>();
		const computeCounts = (id: string): [live: number, deleted: number] => {
			if (computed.has(id)) {
				return [
					this.liveDescendantCounts.get(id) ?? 0,
					this.deletedDescendantCounts.get(id) ?? 0,
				];
			}
			computed.add(id);
			let live = 0;
			let deleted = 0;
			for (const child of this.childrenOf(id)) {
				const [childLive, childDeleted] = computeCounts(child.id);
				if (!child.isDeleted) {
					live += 1 + childLive;
				}
				deleted += (child.isDeleted ? 1 : 0) + childDeleted;
			}
			this.liveDescendantCounts.set(id, live);
			this.deletedDescendantCounts.set(id, deleted);
			return [live, deleted];
		};
		for (const id of this.byId.keys()) {
			computeCounts(id);
		}
	}

	get root(): AppCoreBookmarkNodeView | null {
		return this.byParent.get(null)?.[0] ?? null;
	}

	get(id: string | null | undefined): AppCoreBookmarkNodeView | null {
		return id ? (this.byId.get(id) ?? null) : null;
	}

	/** The root mirrors the library itself; the server rejects changes to it. */
	isRoot(node: AppCoreBookmarkNodeView): boolean {
		return node.parentId === null;
	}

	childrenOf(id: string): readonly AppCoreBookmarkNodeView[] {
		return this.byParent.get(id) ?? NO_NODES;
	}

	/** Root first, the node itself last. */
	pathTo(id: string): AppCoreBookmarkNodeView[] {
		const path: AppCoreBookmarkNodeView[] = [];
		const seen = new Set<string>();
		let current = this.get(id);
		while (current && !seen.has(current.id)) {
			seen.add(current.id);
			path.unshift(current);
			current = this.get(current.parentId);
		}
		return path;
	}

	isWithin(id: string, ancestorId: string): boolean {
		return this.pathTo(id).some((node) => node.id === ancestorId);
	}

	countLiveDescendants(id: string): number {
		return this.liveDescendantCounts.get(id) ?? 0;
	}

	/** Deleted items anywhere below, including inside live folders. */
	countDeletedDescendants(id: string): number {
		return this.deletedDescendantCounts.get(id) ?? 0;
	}

	/** Folders in display order, descending only where `isExpanded` allows. */
	folderRows(isExpanded: (id: string, depth: number) => boolean): FolderRow[] {
		const rows: FolderRow[] = [];
		const visit = (node: AppCoreBookmarkNodeView, depth: number) => {
			const folders = this.childrenOf(node.id).filter(isLiveFolder);
			const expanded = folders.length > 0 && isExpanded(node.id, depth);
			rows.push({ node, depth, hasChildren: folders.length > 0, expanded });
			if (expanded) {
				for (const folder of folders) {
					visit(folder, depth + 1);
				}
			}
		};
		if (this.root) {
			visit(this.root, 0);
		}
		return rows;
	}

	/** Folders that can receive all of `nodeIds` without making a cycle. */
	moveTargets(...nodeIds: string[]): FolderRow[] {
		const moving = new Set(nodeIds);
		return this.folderRows(() => true).filter(
			(row) => !this.pathTo(row.node.id).some((node) => moving.has(node.id)),
		);
	}
}

export function displayTitle(
	node: AppCoreBookmarkNodeView,
	t: Translate,
): string {
	if (node.title) {
		return node.title;
	}
	return node.nodeType === "bookmark"
		? (node.url ?? t("common.untitled"))
		: t("libraries.untitledFolder");
}

export function urlHost(url: string | null): string {
	if (!url || !URL.canParse(url)) {
		return url ?? "";
	}
	return new URL(url).host.replace(/^www\./, "") || url;
}

/** Accepts what people paste; returns null when it cannot become a URL. */
export function normalizeUrlInput(input: string): string | null {
	const trimmed = input.trim();
	if (trimmed.length === 0 || /\s/.test(trimmed)) {
		return null;
	}
	const hasScheme =
		/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ||
		/^(?:about|data|javascript|mailto|place):/i.test(trimmed);
	const candidate = hasScheme ? trimmed : `https://${trimmed}`;
	return URL.canParse(candidate) ? candidate : null;
}

function isLiveFolder(node: AppCoreBookmarkNodeView): boolean {
	return node.nodeType === "folder" && !node.isDeleted;
}

function compareText(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}
