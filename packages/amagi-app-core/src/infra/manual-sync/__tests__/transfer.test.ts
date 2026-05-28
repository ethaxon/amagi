import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

import {
	assertBookmarkTransferMode,
	createEmptyTransferSummary,
	dedupeTransferSiblings,
	filterTransferTree,
	normalizeTransferExclusionLines,
	normalizeTransferPath,
	parseNetscapeBookmarks,
	serializeNetscapeBookmarks,
	validateTransferSelector,
} from "../index";
import type { BookmarkTransferNode } from "../types";

globalThis.DOMParser = new JSDOM().window.DOMParser;

describe("bookmark transfer helpers", () => {
	it("validates modes, selectors, and normalized exclusions", () => {
		expect(assertBookmarkTransferMode("merge_import")).toBe("merge_import");
		expect(() => assertBookmarkTransferMode("sync_now")).toThrow(
			"bookmark transfer mode is invalid",
		);
		expect(normalizeTransferPath(" Bookmarks Toolbar / work ")).toBe(
			"bookmarks toolbar/work",
		);
		expect(
			normalizeTransferExclusionLines(" work\nArchive, personal "),
		).toEqual(["work", "Archive", "personal"]);
		expect(() =>
			validateTransferSelector({
				direction: "browser_to_amagi",
				selector: {
					libraryId: "library",
					excludeNodeIds: [],
					excludePaths: [],
					excludeTitles: [],
				},
			}),
		).toThrow("browser source selector is required");
		expect(() =>
			validateTransferSelector({
				direction: "amagi_to_browser",
				targetCanWriteChildren: false,
				selector: {
					libraryId: "library",
					rootNodeId: "root",
					browserFolderId: "0",
					excludeNodeIds: [],
					excludePaths: [],
					excludeTitles: [],
				},
			}),
		).toThrow("selected browser target cannot accept children");
	});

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
		expect(parseNetscapeBookmarks(html)).toEqual(tree);
	});

	it("rejects invalid URLs while parsing bookmark HTML", () => {
		expect(() =>
			parseNetscapeBookmarks('<DL><p><DT><A HREF="not a url">Bad</A></DL><p>'),
		).toThrow("invalid URL");
	});

	it("filters exclusions and dedupes siblings without treating separators as delete keys", () => {
		const summary = createEmptyTransferSummary();
		const filtered = filterTransferTree({
			nodes: [
				folder("Bookmarks Toolbar", [
					folder("Work", [bookmark("Internal", "https://work.example")]),
					folder("Keep", [
						bookmark("One", "https://example.com"),
						bookmark("Duplicate", " https://example.com "),
						separator(),
						separator(),
					]),
				]),
			],
			excludePaths: ["Bookmarks Toolbar/work"],
			excludeTitles: [],
			summary,
		});
		const deduped = dedupeTransferSiblings(filtered, summary);

		expect(summary.excludedSubtrees).toBe(1);
		expect(summary.duplicatesMerged).toBe(1);
		expect(deduped[0]?.children.map((node) => node.title)).toEqual(["Keep"]);
		expect(deduped[0]?.children[0]?.children).toHaveLength(3);
		expect(
			deduped[0]?.children[0]?.children.filter(
				(node) => node.nodeType === "separator",
			),
		).toHaveLength(2);
	});

	it("merges same-title sibling folders recursively instead of dropping later subtrees", () => {
		const summary = createEmptyTransferSummary();
		const deduped = dedupeTransferSiblings(
			[
				folder("Work", [
					bookmark("First", "https://first.example"),
					folder("Nested", [bookmark("Nested One", "https://nested.example")]),
				]),
				folder(" work ", [
					bookmark("Second", "https://second.example"),
					folder("nested", [
						bookmark("Nested Duplicate", "https://nested.example"),
						bookmark("Nested Two", "https://nested-two.example"),
					]),
				]),
			],
			summary,
		);

		expect(deduped).toEqual([
			folder("Work", [
				bookmark("First", "https://first.example"),
				folder("Nested", [
					bookmark("Nested One", "https://nested.example"),
					bookmark("Nested Two", "https://nested-two.example"),
				]),
				bookmark("Second", "https://second.example"),
			]),
		]);
		expect(summary.duplicatesMerged).toBe(3);
		expect(summary.nodesSkipped).toBe(0);
		expect(summary.warnings).toEqual([]);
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
