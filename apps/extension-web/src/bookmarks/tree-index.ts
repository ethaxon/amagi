import type { WebExtensionBookmarkNode } from "./webextension-api";

/** Follows the browser's tree through a plan without reading it again per change. */
export class BookmarkTreeIndex {
	private readonly parentIds = new Map<string, string | null>();
	private readonly childIds = new Map<string, string[]>();
	private readonly indexInParent = new Map<string, number>();

	public constructor(root: WebExtensionBookmarkNode | undefined) {
		const visit = (
			node: WebExtensionBookmarkNode,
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
