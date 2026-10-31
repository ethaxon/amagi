import type { LocalApplyOp } from "@ethaxon/amagi-app-core/sync";
import type {
	WebExtensionBookmarkNode,
	WebExtensionBookmarksApi,
	WebExtensionBookmarksApiProvider,
} from "../webextension-api";

/** A browser whose bookmarks behave like Chrome's, down to its index rules. */
export class FakeBookmarks implements WebExtensionBookmarksApi {
	public readonly calls: string[] = [];
	public failOn: string | null = null;
	private readonly root: WebExtensionBookmarkNode;
	private nextId = 900;

	public constructor(children: WebExtensionBookmarkNode[], rootId = "0") {
		this.root = { id: rootId, title: "", children };
	}

	public get browser(): WebExtensionBookmarksApiProvider {
		return { bookmarks: this };
	}

	/** Titles below a folder, nested as `Folder[child,child]`. */
	public outline(id: string): string {
		const describe = (node: WebExtensionBookmarkNode): string =>
			node.children
				? `${node.title}[${node.children.map(describe).join(",")}]`
				: (node.title ?? "");
		return (this.find(id).children ?? []).map(describe).join(",");
	}

	public async getTree(): Promise<WebExtensionBookmarkNode[]> {
		const copy = (
			node: WebExtensionBookmarkNode,
			parentId?: string,
			index = 0,
		): WebExtensionBookmarkNode => ({
			...node,
			parentId,
			index,
			...(node.children
				? {
						children: node.children.map((child, childIndex) =>
							copy(child, node.id, childIndex),
						),
					}
				: {}),
		});
		return [copy(this.root)];
	}

	public async create(details: {
		parentId?: string;
		index?: number;
		title?: string;
		url?: string;
	}): Promise<WebExtensionBookmarkNode> {
		this.record(`create ${details.title} in ${details.parentId}`);
		const siblings = this.childrenOf(details.parentId);
		const index = checkedIndex(details.index, siblings.length);
		const node: WebExtensionBookmarkNode = {
			id: String(this.nextId++),
			title: details.title,
			...(details.url ? { url: details.url } : { children: [] }),
		};
		siblings.splice(index, 0, node);
		return { ...node, parentId: details.parentId, index };
	}

	public async update(
		id: string,
		changes: { title?: string; url?: string },
	): Promise<WebExtensionBookmarkNode> {
		this.record(`update ${id}`);
		const node = this.find(id);
		if (node.children && changes.url !== undefined) {
			throw new Error("Can't modify the URL of a folder.");
		}
		return Object.assign(node, changes);
	}

	public async move(
		id: string,
		destination: { parentId?: string; index?: number },
	): Promise<WebExtensionBookmarkNode> {
		this.record(`move ${id} to ${destination.parentId}`);
		const node = this.find(id);
		const from = this.parentOf(id);
		const to = this.childrenOf(destination.parentId);
		let index = checkedIndex(destination.index, to.length);
		const current = from.indexOf(node);
		from.splice(current, 1);
		if (from === to && index > current) {
			index -= 1;
		}
		to.splice(index, 0, node);
		return { ...node, parentId: destination.parentId, index };
	}

	public async remove(id: string): Promise<void> {
		this.record(`remove ${id}`);
		const node = this.find(id);
		if (node.children?.length) {
			throw new Error("Can't remove non-empty folder");
		}
		this.parentOf(id).splice(this.parentOf(id).indexOf(node), 1);
	}

	public async removeTree(id: string): Promise<void> {
		this.record(`removeTree ${id}`);
		const node = this.find(id);
		this.parentOf(id).splice(this.parentOf(id).indexOf(node), 1);
	}

	private record(call: string): void {
		if (this.failOn && call.startsWith(this.failOn)) {
			throw new Error(`browser refused ${call}`);
		}
		this.calls.push(call);
	}

	private find(id: string): WebExtensionBookmarkNode {
		const search = (
			node: WebExtensionBookmarkNode,
		): WebExtensionBookmarkNode | null => {
			if (node.id === id) {
				return node;
			}
			for (const child of node.children ?? []) {
				const found = search(child);
				if (found) {
					return found;
				}
			}
			return null;
		};
		const found = search(this.root);
		if (!found) {
			throw new Error(`Can't find bookmark for id ${id}.`);
		}
		return found;
	}

	private childrenOf(id: string | undefined): WebExtensionBookmarkNode[] {
		const { children } = this.find(id ?? "");
		if (!children) {
			throw new Error("Parameter 'parentId' does not specify a folder.");
		}
		return children;
	}

	private parentOf(id: string): WebExtensionBookmarkNode[] {
		const search = (
			node: WebExtensionBookmarkNode,
		): WebExtensionBookmarkNode[] | null => {
			if (node.children?.some((child) => child.id === id)) {
				return node.children;
			}
			for (const child of node.children ?? []) {
				const found = search(child);
				if (found) {
					return found;
				}
			}
			return null;
		};
		return search(this.root) ?? [];
	}
}

function checkedIndex(index: number | undefined, length: number): number {
	if (index !== undefined && (index < 0 || index > length)) {
		throw new Error("Index out of bounds.");
	}
	return index ?? length;
}

export function folder(
	id: string,
	title: string,
	children: WebExtensionBookmarkNode[] = [],
): WebExtensionBookmarkNode {
	return { id, title, children };
}

export function bookmark(id: string, title = id): WebExtensionBookmarkNode {
	return { id, title, url: `https://${id}.example/` };
}

export function op(
	overrides: Partial<LocalApplyOp> &
		Pick<LocalApplyOp, "kind" | "serverNodeId">,
): LocalApplyOp {
	return {
		opId: `op:${overrides.kind}:${overrides.serverNodeId}`,
		phase: 1,
		clientExternalId: null,
		parentServerNodeId: null,
		parentClientExternalId: null,
		nodeType: "bookmark",
		title: overrides.serverNodeId,
		url:
			overrides.nodeType === "folder"
				? null
				: `https://${overrides.serverNodeId}.example/`,
		targetIndex: 0,
		...overrides,
	};
}
