import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

import {
	parseNetscapeBookmarksForWeb,
	serializeNetscapeBookmarks,
} from "../index";
import type { BookmarkTransferNode } from "../peer-tree";

globalThis.DOMParser = new JSDOM().window.DOMParser;

describe("Netscape bookmarks", () => {
	it("serializes and parses nested Netscape bookmark HTML", () => {
		const tree: BookmarkTransferNode[] = [
			{
				nodeType: "folder",
				title: "Bookmarks Toolbar",
				url: null,
				children: [
					{
						nodeType: "bookmark",
						title: "Example & Docs",
						url: "https://example.com?a=1&b=2",
						children: [],
					},
					{
						nodeType: "folder",
						title: "Nested",
						url: null,
						children: [
							{
								nodeType: "separator",
								title: "",
								url: null,
								children: [],
							},
						],
					},
				],
			},
		];

		const html = serializeNetscapeBookmarks(tree);
		expect(html).toContain("Example &amp; Docs");
		expect(html).toContain("a=1&amp;b=2");
		expect(parseNetscapeBookmarksForWeb(html)).toEqual(tree);
	});

	it("keeps a folder with a separator when the server leaves DT open", () => {
		expect(
			parseNetscapeBookmarksForWeb(`<DL><p>
    <DT><H3>Work</H3>
    <DL><p>
        <DT><A HREF="https://one.example">One</A>
        <DT><HR>
        <DT><A HREF="https://two.example">Two</A>
    </DL><p>
    <DT><HR>
</DL><p>`),
		).toEqual([
			folder("Work", [
				bookmark("One", "https://one.example"),
				separator(),
				bookmark("Two", "https://two.example"),
			]),
			separator(),
		]);
	});

	it("rejects invalid URLs while parsing bookmark HTML", () => {
		expect(() =>
			parseNetscapeBookmarksForWeb(
				'<DL><p><DT><A HREF="not a url">Bad</A></DL><p>',
			),
		).toThrow("invalid URL");
	});
});
function folder(
	title: string,
	children: BookmarkTransferNode[],
): BookmarkTransferNode {
	return { nodeType: "folder", title, url: null, children };
}

function bookmark(title: string, url: string): BookmarkTransferNode {
	return { nodeType: "bookmark", title, url, children: [] };
}

function separator(): BookmarkTransferNode {
	return { nodeType: "separator", title: "", url: null, children: [] };
}
