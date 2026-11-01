import { describe, expect, it } from "vitest";
import { normalizeUrlInput, urlHost } from "../bookmarks/url";
import { BookmarkTree } from "../routes/_app/libraries/-tree-model";
import { bookmarkNode, libraryNodes } from "../testing/bookmark.fixture";

describe("BookmarkTree", () => {
	const tree = new BookmarkTree(libraryNodes);

	it("orders siblings by sort key, then by creation time", () => {
		expect(tree.childrenOf("root").map((node) => node.id)).toEqual([
			"read",
			"dev",
		]);
		const tied = new BookmarkTree([
			bookmarkNode({ id: "late", createdAt: "2026-02-01T00:00:00Z" }),
			bookmarkNode({ id: "early", createdAt: "2026-01-01T00:00:00Z" }),
		]);
		expect(tied.childrenOf("root").map((node) => node.id)).toEqual([
			"early",
			"late",
		]);
	});

	it("reports the path from the root and survives a parent cycle", () => {
		expect(tree.pathTo("book").map((node) => node.id)).toEqual([
			"root",
			"dev",
			"rust",
			"book",
		]);
		const cyclic = new BookmarkTree([
			bookmarkNode({ id: "a", parentId: "b" }),
			bookmarkNode({ id: "b", parentId: "a" }),
		]);
		expect(cyclic.pathTo("a")).toHaveLength(2);
	});

	it("counts only live descendants", () => {
		expect(tree.countLiveDescendants("dev")).toBe(2);
	});

	it("lists folders under expanded parents only", () => {
		expect(
			tree.folderRows((_, depth) => depth === 0).map((row) => row.node.id),
		).toEqual(["root", "read", "dev"]);
		expect(
			tree
				.folderRows(() => true)
				.map((row) => [row.node.id, row.depth, row.hasChildren]),
		).toEqual([
			["root", 0, true],
			["read", 1, false],
			["dev", 1, true],
			["rust", 2, false],
		]);
	});

	it("never offers a folder itself or its descendants as a move target", () => {
		expect(tree.moveTargets("dev").map((row) => row.node.id)).toEqual([
			"root",
			"read",
		]);
	});
});

describe("normalizeUrlInput", () => {
	it.each([
		["example.org/a", "https://example.org/a"],
		["  http://wiki.lan:8080/  ", "http://wiki.lan:8080/"],
		["localhost:7800", "https://localhost:7800"],
		["javascript:void(0)", "javascript:void(0)"],
	])("accepts %s", (input, expected) => {
		expect(normalizeUrlInput(input)).toBe(expected);
	});

	it.each(["", "   ", "not a url", "https://"])("rejects %j", (input) => {
		expect(normalizeUrlInput(input)).toBeNull();
	});
});

it("shortens an address to its host", () => {
	expect(urlHost("https://www.example.org/path")).toBe("example.org");
	expect(urlHost("javascript:void(0)")).toBe("javascript:void(0)");
	expect(urlHost(null)).toBe("");
});
