import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
	BookmarkManager,
	buildCreateNodeDraft,
	buildDeleteRequest,
	buildMoveNodeDraft,
	buildUpdateNodeDraft,
	toBookmarkTreeItems,
} from "../BookmarkManager";
import type { BookmarkTreeViewModel } from "../types";

const tree: BookmarkTreeViewModel = {
	library: {
		id: "library-1",
		kind: "normal",
		name: "Default",
		currentRevisionClock: 3,
	},
	nodes: [
		{
			id: "root",
			libraryId: "library-1",
			parentId: null,
			nodeType: "folder",
			title: "Default",
			sortKey: "root",
			isDeleted: false,
		},
		{
			id: "folder",
			libraryId: "library-1",
			parentId: "root",
			nodeType: "folder",
			title: "Work",
			sortKey: "a",
			isDeleted: false,
		},
		{
			id: "bookmark",
			libraryId: "library-1",
			parentId: "folder",
			nodeType: "bookmark",
			title: "Example",
			sortKey: "b",
			url: "https://example.com",
			isDeleted: false,
		},
	],
};

describe("BookmarkManager", () => {
	it("renders loading, empty, error, and populated states", () => {
		expect(renderToStaticMarkup(<BookmarkManager state="loading" />)).toContain(
			"Loading bookmarks",
		);
		expect(renderToStaticMarkup(<BookmarkManager state="empty" />)).toContain(
			"No bookmark library",
		);
		expect(
			renderToStaticMarkup(
				<BookmarkManager state="error" errorMessage="No session" />,
			),
		).toContain("No session");
		expect(
			renderToStaticMarkup(
				<BookmarkManager state="ready" tree={tree} selectedNodeId="bookmark" />,
			),
		).toContain("Example");
	});

	it("renders extension panel and mobile layout class names", () => {
		expect(
			renderToStaticMarkup(
				<BookmarkManager state="ready" tree={tree} layout="extension-panel" />,
			),
		).toContain("amagi-bookmark-ui--extension-panel");
		expect(
			renderToStaticMarkup(
				<BookmarkManager state="ready" tree={tree} layout="mobile" />,
			),
		).toContain("amagi-bookmark-ui--mobile");
	});

	it("hides mutation controls in read-only extension layout", () => {
		const markup = renderToStaticMarkup(
			<BookmarkManager
				state="ready"
				tree={tree}
				layout="extension-panel"
				readOnly
			/>,
		);
		expect(markup).toContain("amagi-bookmark-ui--extension-panel");
		expect(markup).not.toContain("Review delete");
		expect(markup).not.toContain("Create");
	});

	it("orders tree items and builds callback payloads", () => {
		const items = toBookmarkTreeItems(tree);
		expect(items[0]?.children[0]?.node.id).toBe("folder");
		expect(
			buildCreateNodeDraft("root", "bookmark", "  Docs  ", " https://a.test "),
		).toEqual({
			parentId: "root",
			nodeType: "bookmark",
			title: "Docs",
			url: "https://a.test",
			sortKey: "manual",
		});

		const formData = new FormData();
		formData.set("title", "Renamed");
		formData.set("url", "https://renamed.test");
		formData.set("sortKey", "z");
		expect(buildUpdateNodeDraft(tree.nodes[2]!, formData)).toEqual({
			title: "Renamed",
			url: "https://renamed.test",
			sortKey: "z",
		});

		const moveData = new FormData();
		moveData.set("parentId", "folder");
		moveData.set("moveSortKey", "c");
		expect(buildMoveNodeDraft(moveData)).toEqual({
			parentId: "folder",
			sortKey: "c",
		});
		expect(buildDeleteRequest(tree.nodes[1]!, "single")).toEqual({
			nodeId: "folder",
			recursive: false,
		});
		expect(buildDeleteRequest(tree.nodes[1]!, "recursive")).toEqual({
			nodeId: "folder",
			recursive: true,
		});
	});
});
