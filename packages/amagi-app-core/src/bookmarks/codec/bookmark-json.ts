import { scope, type } from "arktype";
import type { BookmarkTransferNode } from "../../sync/peer-tree";
import { BookmarkFolderRole } from "../write-policy";

const treeDocument = scope({
	node: {
		nodeType: "'folder' | 'bookmark' | 'separator'",
		title: "string",
		"folderRole?": type.enumerated(...Object.values(BookmarkFolderRole)),
		url: "string | null",
		children: "node[]",
	},
	roots: "node[]",
}).export().roots;

export function parseBookmarkTreeJson(text: string): BookmarkTransferNode[] {
	return treeDocument.assert(JSON.parse(text));
}
