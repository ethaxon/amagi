import { SyncErrorCode } from "@ethaxon/amagi-app-core/sync";
import { describe, expect, it } from "vitest";
import { listBookmarkAnchors, readBookmarkSubtree } from "../tree-reader";
import { bookmark, FakeBookmarks, folder } from "./fake-bookmarks.fixture";

describe("browser bookmark anchors", () => {
	it("discovers Chrome roots and ordinary folders as stable targets", async () => {
		const targets = await listBookmarkAnchors(
			new FakeBookmarks([
				{
					id: "1",
					parentId: "0",
					title: "Bookmarks Bar",
					children: [
						{
							id: "work",
							parentId: "1",
							title: "work",
							children: [],
						},
					],
				},
				{ id: "2", parentId: "0", title: "Other Bookmarks", children: [] },
				{ id: "3", parentId: "0", title: "Mobile Bookmarks", children: [] },
			]).browser,
		);

		expect(targets[0]).toMatchObject({
			preferred: true,
			canWriteDescendants: true,
		});
		expect(
			targets.map((target) => [
				target.id,
				target.rootKind,
				target.canWriteChildren,
			]),
		).toEqual([
			["0", "root", false],
			["1", "toolbar", true],
			["work", "folder", true],
			["2", "other", true],
			["3", "mobile", true],
		]);
	});

	it("uses native folder roles and ancestry even when titles and IDs suggest another role", async () => {
		const anchors = await listBookmarkAnchors(
			new FakeBookmarks([
				{
					id: "2",
					folderType: "bookmarks-bar",
					title: "お気に入り",
					children: [
						{ id: "mobile______", title: "移动设备", children: [] },
						{ id: "my-toolbar", title: "Bookmarks bar", children: [] },
						{ id: "empty", title: "", children: [] },
					],
				},
				{ id: "my-menu", title: "其他书签", children: [] },
				{ id: "account", folderType: "other", title: "Mobile", children: [] },
				{ id: "phone", folderType: "mobile", title: "書籤", children: [] },
				{
					id: "managed",
					folderType: "managed",
					children: [{ id: "policy", children: [] }],
				},
			]).browser,
		);
		expect(anchors.map(({ rootKind }) => rootKind)).toEqual([
			"root",
			"toolbar",
			"folder",
			"folder",
			"folder",
			"folder",
			"other",
			"mobile",
			"folder",
			"folder",
		]);
		expect(anchors[0]?.title).toBe("");
		expect(anchors[4]).toMatchObject({ parentId: "2", title: "" });
		expect(anchors.filter((a) => !a.canWriteChildren).map((a) => a.id)).toEqual(
			["0", "managed", "policy"],
		);
	});

	it("discovers Firefox toolbar, unfiled, and mobile roots by well-known ids", async () => {
		const targets = await listBookmarkAnchors(
			new FakeBookmarks(
				[
					{
						id: "toolbar_____",
						parentId: "root________",
						title: "书签工具栏",
						children: [],
					},
					{
						id: "unfiled_____",
						parentId: "root________",
						title: "Unfiled",
						children: [],
					},
					{
						id: "mobile______",
						parentId: "root________",
						title: "Mobile",
						children: [],
					},
				],
				"root________",
			).browser,
		);

		expect(targets.map((target) => [target.id, target.rootKind])).toEqual([
			["root________", "root"],
			["toolbar_____", "toolbar"],
			["unfiled_____", "other"],
			["mobile______", "mobile"],
		]);
	});
});
describe("readBookmarkSubtree", () => {
	it("lists what is below the anchor, parents first, with sibling indexes", async () => {
		const fake = new FakeBookmarks([
			folder("1", "Bar", [
				folder("10", "Dev", [bookmark("11", "Rust"), { id: "12", title: "" }]),
				bookmark("13", "News"),
			]),
			folder("2", "Other", [bookmark("20")]),
		]);
		expect(
			(
				await readBookmarkSubtree({
					browser: fake.browser,
					localAnchorExternalId: "1",
				})
			).nodes,
		).toEqual([
			{
				clientExternalId: "10",
				parentClientExternalId: "1",
				nodeType: "folder",
				title: "Dev",
				url: null,
				index: 0,
			},
			{
				clientExternalId: "11",
				parentClientExternalId: "10",
				nodeType: "bookmark",
				title: "Rust",
				url: "https://11.example/",
				index: 0,
			},
			{
				clientExternalId: "12",
				parentClientExternalId: "10",
				nodeType: "separator",
				title: "",
				url: null,
				index: 1,
			},
			{
				clientExternalId: "13",
				parentClientExternalId: "1",
				nodeType: "bookmark",
				title: "News",
				url: "https://13.example/",
				index: 1,
			},
		]);
	});

	it("reads a Firefox separator as one, whatever URL it carries", async () => {
		const fake = new FakeBookmarks([
			folder("1", "Bar", [
				{ id: "10", title: "", type: "separator", url: "data:" },
			]),
		]);
		expect(
			(
				await readBookmarkSubtree({
					browser: fake.browser,
					localAnchorExternalId: "1",
				})
			).nodes,
		).toMatchObject([{ nodeType: "separator", url: null }]);
	});

	it.each(["404", "10"])("rejects %s, which is no folder", async (id) => {
		const fake = new FakeBookmarks([folder("1", "Bar", [bookmark("10")])]);
		await expect(
			readBookmarkSubtree({
				browser: fake.browser,
				localAnchorExternalId: id,
			}),
		).rejects.toMatchObject({ code: SyncErrorCode.LocalAnchorNotFound });
	});
});
