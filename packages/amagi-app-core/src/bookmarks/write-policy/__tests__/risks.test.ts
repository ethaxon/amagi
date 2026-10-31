import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { snapshotPeerTree } from "../../../sync/peer-tree";
import { parseNetscapeBookmarksForWeb } from "../../codec/netscape-html";
import { compareBookmarkReadback } from "../../representation/readback";
import { bookmarkWriteRisks } from "../risks";

globalThis.DOMParser = new JSDOM().window.DOMParser;

describe("Safari HTML writeback", () => {
	it.each([
		{
			name: "different URLs with the same title",
			input:
				'<DT><A HREF="https://one.example">Same</A><DT><A HREF="https://two.example">Same</A><DT><A HREF="https://three.example">Same</A>',
			output: '<DT><A HREF="https://three.example">Same</A>',
			risk: { duplicateTitle: "Same" },
		},
		{
			name: "identical duplicates",
			input:
				'<DT><A HREF="https://one.example">Same</A><DT><A HREF="https://one.example">Same</A>',
			output: '<DT><A HREF="https://one.example">Same</A>',
			risk: { duplicateTitle: "Same" },
		},
		{
			name: "two sibling folders with the same title",
			input:
				'<DT><H3>Work</H3><DL><DT><A HREF="https://one.example">F</A></DL><DT><H3>Work</H3><DL><DT><A HREF="https://two.example">S</A></DL>',
			output:
				'<DT><H3>Work</H3><DL><DT><A HREF="https://one.example">F</A><DT><A HREF="https://two.example">S</A></DL>',
			risk: { duplicateTitle: "Work" },
		},
		{
			name: "consecutive separators",
			input:
				'<DT><A HREF="https://one.example">One</A><DT><HR><DT><HR><DT><A HREF="https://two.example">Two</A>',
			output:
				'<DT><A HREF="https://one.example">One</A><DT><A HREF="https://two.example">Two</A>',
			risk: { dropsSeparators: true },
		},
	])("warns about $name before writing and rejects the lossy re-export", ({
		input,
		output,
		risk,
	}) => {
		const expected = parseNetscapeBookmarksForWeb(
			`<DL><DT><H3>Example</H3></DT><DL>${input}</DL></DL>`,
		);
		const observed = parseNetscapeBookmarksForWeb(
			`<H1>Bookmarks</H1><DT><H3>Example</H3><DL>${output}</DL>`,
		);
		const { localNodes: nodes } = snapshotPeerTree({
			nodes: expected,
			anchorId: "root",
			observationId: "read",
		});
		expect(bookmarkWriteRisks({ nodes, target: "safari" })).toMatchObject(risk);
		expect(bookmarkWriteRisks({ nodes, target: "firefox" })).toBeNull();
		expect(
			compareBookmarkReadback({ expected, observed, target: "safari" }).status,
		).toBe("mismatch");
	});
	it("does not confuse different parents, case, or node types", () => {
		const nodes = parseNetscapeBookmarksForWeb(
			'<DT><H3>Work</H3><DL><DT><A HREF="https://one.example">Name</A><DT><A HREF="https://one.example">name</A></DL><DT><H3>Home</H3><DL><DT><A HREF="https://two.example">Name</A></DL><DT><A HREF="https://three.example">Work</A>',
		);
		const { localNodes } = snapshotPeerTree({
			nodes,
			anchorId: "root",
			observationId: "read",
		});
		expect(
			bookmarkWriteRisks({ nodes: localNodes, target: "safari" }),
		).toBeNull();
	});
	it("warns about favorites redirection without renaming the source folder", () => {
		const nodes = [
			{
				nodeType: "folder" as const,
				parentClientExternalId: "root",
				title: "Bookmarks Bar",
			},
		];
		expect(bookmarkWriteRisks({ target: "safari", nodes })).toMatchObject({
			movesToFavorites: true,
		});
		expect(nodes[0].title).toBe("Bookmarks Bar");
	});
});
