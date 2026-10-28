import { scope } from "arktype";
import type { BookmarkTransferNode } from "../../sync/peer-tree";

const treeDocument = scope({
	node: {
		nodeType: "'folder' | 'bookmark' | 'separator'",
		title: "string",
		url: "string | null",
		children: "node[]",
	},
	roots: "node[]",
}).export().roots;

export function parseBookmarkTreeJson(text: string): BookmarkTransferNode[] {
	return treeDocument.assert(JSON.parse(text));
}
