import type { AppCoreBookmarkNodeView } from "../api-client";

export function bookmarkNode(
	overrides: Partial<AppCoreBookmarkNodeView> & { id: string },
): AppCoreBookmarkNodeView {
	return {
		libraryId: "library",
		parentId: "root",
		nodeType: "bookmark",
		title: overrides.id,
		url: null,
		urlNormalized: null,
		sortKey: "m",
		isDeleted: false,
		createdAt: "2026-01-01T00:00:00Z",
		updatedAt: "2026-01-01T00:00:00Z",
		...overrides,
	};
}

export const libraryNodes: AppCoreBookmarkNodeView[] = [
	bookmarkNode({
		id: "root",
		parentId: null,
		nodeType: "folder",
		title: "Daily",
	}),
	bookmarkNode({ id: "dev", nodeType: "folder", title: "Dev", sortKey: "b" }),
	bookmarkNode({
		id: "rust",
		parentId: "dev",
		nodeType: "folder",
		title: "Rust",
	}),
	bookmarkNode({
		id: "book",
		parentId: "rust",
		title: "The Rust Book",
		url: "https://doc.rust-lang.org/book/",
	}),
	bookmarkNode({
		id: "gone",
		parentId: "dev",
		title: "Old wiki",
		url: "http://wiki.lan/",
		isDeleted: true,
	}),
	bookmarkNode({
		id: "read",
		nodeType: "folder",
		title: "Reading",
		sortKey: "a",
	}),
];
