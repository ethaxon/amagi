import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import type { BookmarkTransferNode } from "../../../sync/peer-tree";
import {
	parseNetscapeBookmarksForWeb,
	serializeNetscapeBookmarks,
} from "../netscape-html";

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

	it("retains bare separators beside closed and unclosed entries", () => {
		expect(
			parseNetscapeBookmarksForWeb(
				'<DL><HR><DT><A HREF="https://one.example/">One</A><HR><HR><DT><A HREF="https://two.example/">Two</A></DT><HR></DL>',
			),
		).toEqual([
			separator(),
			bookmark("One", "https://one.example/"),
			separator(),
			separator(),
			bookmark("Two", "https://two.example/"),
			separator(),
		]);
	});
	it("refuses to silently drop a second link inside a single entry", () => {
		expect(() =>
			parseNetscapeBookmarksForWeb(
				'<DL><DT><A HREF="https://one.example/">One</A><A HREF="https://two.example/">Two</A></DT></DL>',
			),
		).toThrow("outside the bookmark tree");
	});
	it("retains top-level Safari links after the only, empty favorites list", () => {
		expect(
			parseNetscapeBookmarksForWeb(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
<HTML><H1>Bookmarks</H1>
<DT><H3>Synthetic Favorites</H3>
<DL><p>
</DL><p>
<DT><A HREF="https://example.net/">1</A>
<DT><A HREF="https://example.com/">2</A>
</HTML>`),
		).toEqual([
			folder("Synthetic Favorites", []),
			bookmark("1", "https://example.net/"),
			bookmark("2", "https://example.com/"),
		]);
	});
	it("parses rootless folders and links in order, with open and closed DT tags", () => {
		expect(
			parseNetscapeBookmarksForWeb(`<HTML><H1>Bookmarks</H1>
<DT><H3>First</H3>
<DL><p>
 <DT><A HREF="https://first.example">F</A>
</DL><p>
<DT><A HREF="https://middle.example">Middle</A>
<DT><H3>Last &amp; &#x4E2D;</H3></DT>
<DL><p>
 <DT><A HREF="https://last.example">L</A>
</DL><p>
</HTML>`),
		).toEqual([
			folder("First", [bookmark("F", "https://first.example")]),
			bookmark("Middle", "https://middle.example"),
			folder("Last & 中", [bookmark("L", "https://last.example")]),
		]);
	});
	it("retains a single wrapped list and inline markup in its entries", () => {
		expect(
			parseNetscapeBookmarksForWeb(
				'<div><DL><DT><span><A HREF="https://one.example/">One</A></span></DT></DL></div>',
			),
		).toEqual([bookmark("One", "https://one.example/")]);
	});
	it("allows links without a list wrapper and preserves explicit empty lists", () => {
		expect(
			parseNetscapeBookmarksForWeb('<DT><A HREF="about:blank">Blank</A>'),
		).toEqual([bookmark("Blank", "about:blank")]);
		expect(parseNetscapeBookmarksForWeb("<DL><p></DL>")).toEqual([]);
	});
	it.each([
		"<HTML><H1>Bookmarks</H1></HTML>",
		"<DL></DL><DL></DL>",
		'<A HREF="https://outside.example/">Lost</A><DL></DL>',
		'<DL></DL><DT><A HREF="https://outside.example/">Lost</A>',
		'<DL><DT><A HREF="https://inside.example/">Inside</A></DT></DL><DL></DL>',
		"<DL><DT>broken</DT></DL>",
		"<DT><H3>Folder</H3><DL></DL><DL></DL>",
	])("rejects ambiguous or incomplete bookmark markup %s", (html) => {
		expect(() => parseNetscapeBookmarksForWeb(html)).toThrow();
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
