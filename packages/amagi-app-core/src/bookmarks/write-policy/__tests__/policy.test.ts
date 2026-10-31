import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { materializePeerTree, snapshotPeerTree } from "../../../sync/peer-tree";
import {
	parseNetscapeBookmarksForWeb,
	serializeNetscapeBookmarks,
} from "../../codec/netscape-html";
import { compareBookmarkReadback } from "../../representation/readback";
import {
	assessFileWrites,
	defaultWritePolicy,
	writeRepresentation,
	writeTargetForBrowser,
} from "../index";

globalThis.DOMParser = new JSDOM().window.DOMParser;
const selection = {
	excludePaths: ["Private"],
	excludeTitles: [],
	replaceDestination: false,
};
describe("bookmark file write policy", () => {
	it("keeps the toolbar role across a plan without guessing from titles or fixing ordinary siblings", () => {
		const nodes = parseNetscapeBookmarksForWeb(
			'<DL><DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bar</H3></DT><DL></DL><DT><H3>Bar</H3></DT><DL></DL></DL>',
		);
		const { localNodes, folderRoles } = snapshotPeerTree({
			nodes,
			anchorId: "root",
			observationId: "obs",
		});
		const policy = {
			...defaultWritePolicy(writeTargetForBrowser("Edge")),
			folderRoles,
		};
		expect(folderRoles).toEqual({ "obs/0": "toolbar" });
		expect(localNodes[0]).not.toHaveProperty("folderRole");
		const options = { policy, selection, nodes: localNodes, anchorId: "root" };
		expect(
			assessFileWrites({ ...options, direction: "bidirectional" }),
		).toEqual({
			...selection,
			excludeNodeTypes: ["separator"],
			fixedNodeIds: ["obs/0"],
			lockedParentIds: [],
		});
		policy.preferences.protectFolders = false;
		policy.preferences.lockRoot = true;
		policy.preferences.skipSeparators = false;
		expect(assessFileWrites({ ...options, direction: "pull" })).toEqual({
			...selection,
			fixedNodeIds: [],
			lockedParentIds: ["root"],
		});
		expect(assessFileWrites({ ...options, direction: "push" })).toBe(selection);
		const output = materializePeerTree(
			{
				nodes: localNodes,
				anchorId: "root",
				appliedClock: 1,
				createdMappings: [],
			},
			folderRoles,
		);
		const html = serializeNetscapeBookmarks(output);
		expect(parseNetscapeBookmarksForWeb(html)).toEqual(nodes);
		expect(
			compareBookmarkReadback({
				expected: output,
				observed: parseNetscapeBookmarksForWeb(
					html.replace(' PERSONAL_TOOLBAR_FOLDER="true"', ""),
				),
				target: "chromium",
			}).status,
		).toBe("mismatch");
	});
	it("can require exact URLs without losing the target's other defaults", () => {
		const policy = defaultWritePolicy("chrome");
		policy.preferences.projectUrls = false;
		expect(writeRepresentation(policy)).toBe("lossless");
		expect(policy.preferences.skipSeparators).toBe(true);
		expect(defaultWritePolicy("chrome").preferences.projectUrls).toBe(true);
	});
});
