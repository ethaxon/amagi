import { describe, expect, it } from "vitest";

import { createBookmarkAdapter, listLocalBookmarkAnchors } from "../adapter";
import type { BookmarkAccess, BrowserBookmarkNode } from "../api";

describe("createBookmarkAdapter", () => {
	it("loads bookmark tree without the browser root wrapper", async () => {
		const adapter = createBookmarkAdapter({
			browser: {
				bookmarks: {
					async getTree() {
						return [
							{
								id: "0",
								children: [
									{
										id: "1",
										title: "Bookmarks Bar",
										children: [
											{
												id: "2",
												title: "Example",
												url: "https://example.com",
												index: 0,
											},
											{ id: "3", type: "separator", url: "place:separator" },
										],
									},
								],
							},
						];
					},
					async create() {
						throw new Error("not used");
					},
					async update() {
						throw new Error("not used");
					},
					async move() {
						throw new Error("not used");
					},
					async removeTree() {
						throw new Error("not used");
					},
				},
			},
		});

		expect(await adapter.loadBookmarkTree()).toMatchObject({
			rootId: "0",
			nodes: [
				{
					clientExternalId: "1",
					parentClientExternalId: "0",
					nodeType: "folder",
				},
				{
					clientExternalId: "2",
					parentClientExternalId: "1",
					nodeType: "bookmark",
				},
				{
					clientExternalId: "3",
					parentClientExternalId: "1",
					nodeType: "separator",
					url: null,
				},
			],
		});
	});
});

describe("browser bookmark anchors", () => {
	it("discovers Chrome roots and ordinary folders as stable targets", async () => {
		const targets = await listLocalBookmarkAnchors(
			fakeBrowser({
				id: "0",
				children: [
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
				],
			}),
		);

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
		const anchors = await listLocalBookmarkAnchors(
			fakeBrowser({
				id: "0",
				children: [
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
				],
			}),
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
		const targets = await listLocalBookmarkAnchors(
			fakeBrowser({
				id: "root________",
				children: [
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
			}),
		);

		expect(targets.map((target) => [target.id, target.rootKind])).toEqual([
			["root________", "root"],
			["toolbar_____", "toolbar"],
			["unfiled_____", "other"],
			["mobile______", "mobile"],
		]);
	});
});
function fakeBrowser(
	root: BrowserBookmarkNode,
	calls: string[] = [],
): BookmarkAccess {
	let nextId = 1;
	const find = (
		node: BrowserBookmarkNode,
		id: string,
	): BrowserBookmarkNode | null => {
		if (node.id === id) {
			return node;
		}
		for (const child of node.children ?? []) {
			const found = find(child, id);
			if (found) {
				return found;
			}
		}
		return null;
	};
	return {
		bookmarks: {
			async getTree() {
				return [root];
			},
			async create(details) {
				calls.push(
					`create:${details.parentId ?? "root"}:${details.title ?? ""}`,
				);
				const parent = find(root, details.parentId ?? root.id);
				if (!parent) {
					throw new Error("parent not found");
				}
				const node: BrowserBookmarkNode = {
					id: `created-${nextId}`,
					parentId: parent.id,
					title: details.title,
					...(details.url ? { url: details.url } : { children: [] }),
				};
				nextId += 1;
				parent.children ??= [];
				parent.children.splice(
					details.index ?? parent.children.length,
					0,
					node,
				);
				return node;
			},
			async update(id, changes) {
				const node = find(root, id);
				if (!node) {
					throw new Error("node not found");
				}
				Object.assign(node, changes);
				return node;
			},
			async move(id, destination) {
				const node = find(root, id);
				const parent = find(root, destination.parentId ?? root.id);
				if (!node || !parent) {
					throw new Error("node not found");
				}
				node.parentId = parent.id;
				return node;
			},
			async remove(id) {
				calls.push(`remove:${id}`);
			},
			async removeTree(id) {
				calls.push(`removeTree:${id}`);
			},
		},
	};
}
