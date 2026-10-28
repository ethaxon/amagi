import type { BookmarkTransferNode } from "../../sync/peer-tree";
import { parseBookmarkTreeJson } from "./bookmark-json";
import {
	parseNetscapeBookmarksForWeb,
	serializeNetscapeBookmarks,
} from "./netscape-html";

export const DocumentFormat = {
	NetscapeHtml: "netscape_html",
	TreeJson: "tree_json",
} as const;
export type DocumentFormat =
	(typeof DocumentFormat)[keyof typeof DocumentFormat];

export interface BookmarkCodec {
	accept: string;
	filename: string;
	contentType: string;
	decode(text: string): BookmarkTransferNode[];
	encode(nodes: BookmarkTransferNode[]): string;
}

export const bookmarkCodecsForWeb: Record<DocumentFormat, BookmarkCodec> = {
	[DocumentFormat.NetscapeHtml]: {
		accept: ".html,.htm,text/html",
		filename: "amagi-bookmarks.html",
		contentType: "text/html;charset=utf-8",
		decode: parseNetscapeBookmarksForWeb,
		encode: serializeNetscapeBookmarks,
	},
	[DocumentFormat.TreeJson]: {
		accept: ".json,application/json",
		filename: "amagi-bookmarks.json",
		contentType: "application/json",
		decode: parseBookmarkTreeJson,
		encode: (nodes) => JSON.stringify(nodes, null, 2),
	},
};
