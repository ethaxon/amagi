import {
	assessBookmarkStructure,
	type BookmarkNodeProtection,
} from "@ethaxon/amagi-app-core/bookmarks/write-policy";
import type { WebExtensionBookmarkNode } from "./webextension-api";

export function isManaged(node: WebExtensionBookmarkNode): boolean {
	return node.unmodifiable !== undefined || node.folderType === "managed";
}

export function nativeWriteConstraints(anchor: WebExtensionBookmarkNode) {
	const root = anchor.parentId == null;
	const nodes: BookmarkNodeProtection[] = [];
	function visit(parent: WebExtensionBookmarkNode) {
		for (const node of parent.children ?? []) {
			nodes.push({
				id: node.id,
				parentId: parent.id,
				folder: !!node.children,
				managed: isManaged(node),
				fixed: node.folderType !== undefined || (root && parent === anchor),
			});
			if (node.children) visit(node);
		}
	}
	visit(anchor);
	return assessBookmarkStructure({
		anchorId: anchor.id,
		managed: isManaged(anchor),
		lockRoot: root,
		nodes,
	});
}
