import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { parseBookmarkTreeJson } from "../../bookmarks/codec/bookmark-json";
import {
	parseNetscapeBookmarksForWeb,
	serializeNetscapeBookmarks,
} from "../../bookmarks/codec/netscape-html";
import { materializePeerTree, snapshotPeerTree } from "../peer-tree";

globalThis.DOMParser = new JSDOM().window.DOMParser;

describe("peer tree observations", () => {
	it("preserves folder order, duplicates and separators across codecs and observation ids", () => {
		const tree = parseNetscapeBookmarksForWeb(
			'<DL><DT><H3>Work</H3></DT><DL><DT><HR></DT><DT><A HREF="https://example.org/">A</A></DT><DT><A HREF="https://example.org/">A</A></DT></DL></DL>',
		);
		const input = snapshotPeerTree({
			nodes: tree,
			anchorId: "root",
			observationId: "first",
		});
		const copy = snapshotPeerTree({
			nodes: parseBookmarkTreeJson(JSON.stringify(tree)),
			anchorId: "root",
			observationId: "second",
		});
		expect(copy.localNodes[0].clientExternalId).not.toBe(
			input.localNodes[0].clientExternalId,
		);
		const output = materializePeerTree({
			anchorId: "root",
			nodes: copy.localNodes.reverse(),
			appliedClock: 2,
			createdMappings: [],
		});
		expect(output).toEqual(tree);
		expect(
			parseNetscapeBookmarksForWeb(serializeNetscapeBookmarks(output)),
		).toEqual(tree);
	});
	it("retains import metadata at its observed node and accepts empty scopes", () => {
		const meta = { tags: ["reading"] };
		const { localNodes, createMetadata } = snapshotPeerTree({
			nodes: [
				{
					nodeType: "bookmark",
					title: "A",
					url: "https://example.org/",
					children: [],
					meta,
				},
			],
			anchorId: "root",
			observationId: "obs",
		});
		expect(createMetadata[localNodes[0].clientExternalId]).toEqual(meta);
		expect(
			parseNetscapeBookmarksForWeb(serializeNetscapeBookmarks([])),
		).toEqual([]);
	});
});
