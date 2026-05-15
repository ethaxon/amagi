import type { LocalApplyOp } from "@ethaxon/amagi-sync-client";
import { describe, expect, it } from "vitest";

import {
	applyBrowserTransfer,
	createWebExtBookmarkAdapter,
	discoverBrowserBookmarkTargets,
	loadBrowserBookmarkSubtree,
	previewBrowserTransfer,
} from "../index";
import type { BrowserBookmarkNodeLike, BrowserLike } from "../types";

describe("createWebExtBookmarkAdapter", () => {
	it("loads bookmark tree without the browser root wrapper", async () => {
		const adapter = createWebExtBookmarkAdapter({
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

		const forest = await adapter.loadTree();
		expect(forest).toHaveLength(1);
		expect(forest[0]?.clientExternalId).toBe("1");
		expect(forest[0]?.children?.[0]?.clientExternalId).toBe("2");
	});

	it("applies create update move delete ops through bookmark APIs", async () => {
		const calls: string[] = [];
		const adapter = createWebExtBookmarkAdapter({
			browser: {
				bookmarks: {
					async getTree() {
						return [];
					},
					async create(details) {
						calls.push(
							`create:${details.parentId ?? "root"}:${details.title ?? ""}`,
						);
						return { id: "created-1", title: details.title };
					},
					async update(id, changes) {
						calls.push(`update:${id}:${changes.title ?? ""}`);
						return { id, title: changes.title };
					},
					async move(id, destination) {
						calls.push(`move:${id}:${destination.parentId ?? "root"}`);
						return { id, parentId: destination.parentId };
					},
					async removeTree(id) {
						calls.push(`delete:${id}`);
					},
				},
			},
		});

		const applyResult = await adapter.applyLocalPlan([
			{
				kind: "create",
				phase: 1,
				serverNodeId: "server-created-1",
				clientExternalId: "client-new",
				parentClientExternalId: "1",
				nodeType: "bookmark",
				title: "Created",
				url: "https://created.example",
				sortKey: "2",
			},
			{
				kind: "update",
				phase: 2,
				clientExternalId: "2",
				title: "Updated",
				url: "https://updated.example",
			},
			{
				kind: "move",
				phase: 3,
				clientExternalId: "2",
				parentClientExternalId: "3",
				sortKey: "1",
			},
			{
				kind: "delete",
				phase: 4,
				clientExternalId: "4",
			},
		] satisfies LocalApplyOp[]);

		expect(calls).toEqual([
			"create:1:Created",
			"update:2:Updated",
			"move:2:3",
			"delete:4",
		]);
		expect(applyResult.createdMappings).toEqual([
			{
				serverNodeId: "server-created-1",
				clientExternalId: "created-1",
			},
		]);
	});

	it("creates folders without a URL and bookmarks with URL plus index", async () => {
		const createCalls: unknown[] = [];
		const adapter = createWebExtBookmarkAdapter({
			browser: {
				bookmarks: {
					async getTree() {
						return [];
					},
					async create(details) {
						createCalls.push(details);
						return {
							id: `created-${createCalls.length}`,
							title: details.title,
						};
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

		const applyResult = await adapter.applyLocalPlan([
			{
				kind: "create",
				phase: 1,
				serverNodeId: "server-folder",
				clientExternalId: "local-folder",
				parentClientExternalId: null,
				nodeType: "folder",
				title: "Folder",
				url: null,
				sortKey: "0",
			},
			{
				kind: "create",
				phase: 1,
				serverNodeId: "server-bookmark",
				clientExternalId: "local-bookmark",
				parentClientExternalId: "created-1",
				nodeType: "bookmark",
				title: "Bookmark",
				url: "https://example.com",
				sortKey: "3",
			},
		] satisfies LocalApplyOp[]);

		expect(createCalls).toEqual([
			{ index: 0, title: "Folder" },
			{
				parentId: "created-1",
				index: 3,
				title: "Bookmark",
				url: "https://example.com",
			},
		]);
		expect(applyResult.createdMappings).toEqual([
			{ serverNodeId: "server-folder", clientExternalId: "created-1" },
			{ serverNodeId: "server-bookmark", clientExternalId: "created-2" },
		]);
	});

	it("prefers removeTree for folder delete when both remove APIs exist", async () => {
		const calls: string[] = [];
		const adapter = createWebExtBookmarkAdapter({
			browser: {
				bookmarks: {
					async getTree() {
						return [];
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
					async remove(id) {
						calls.push(`remove:${id}`);
					},
					async removeTree(id) {
						calls.push(`removeTree:${id}`);
					},
				},
			},
		});

		await adapter.applyLocalPlan([
			{
				kind: "delete",
				phase: 4,
				clientExternalId: "folder-1",
			},
		] satisfies LocalApplyOp[]);

		expect(calls).toEqual(["removeTree:folder-1"]);
	});

	it("falls back to remove when removeTree is unavailable", async () => {
		const calls: string[] = [];
		const adapter = createWebExtBookmarkAdapter({
			browser: {
				bookmarks: {
					async getTree() {
						return [];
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
					async remove(id) {
						calls.push(`remove:${id}`);
					},
				},
			},
		});

		await adapter.applyLocalPlan([
			{
				kind: "delete",
				phase: 4,
				clientExternalId: "bookmark-1",
			},
		] satisfies LocalApplyOp[]);

		expect(calls).toEqual(["remove:bookmark-1"]);
	});
});

describe("native browser bookmark transfer", () => {
	it("discovers Chrome roots and ordinary folders as stable targets", async () => {
		const targets = await discoverBrowserBookmarkTargets(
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

	it("discovers Firefox toolbar, unfiled, and mobile roots by well-known ids", async () => {
		const targets = await discoverBrowserBookmarkTargets(
			fakeBrowser(
				{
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
				},
				"Firefox",
			),
		);

		expect(targets.map((target) => [target.id, target.rootKind])).toEqual([
			["root________", "root"],
			["toolbar_____", "toolbar"],
			["unfiled_____", "other"],
			["mobile______", "mobile"],
		]);
	});

	it("loads selected subtree only and applies exclude title/path rules", async () => {
		const nodes = await loadBrowserBookmarkSubtree({
			browser: fakeBrowser({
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
								children: [
									{
										id: "secret",
										parentId: "work",
										title: "Secret",
										url: "https://secret.example",
									},
								],
							},
							{
								id: "keep",
								parentId: "1",
								title: "Keep",
								url: "https://keep.example",
							},
						],
					},
				],
			}),
			selector: {
				browserFolderId: "1",
				browserFolderPath: "Bookmarks Bar",
				excludePaths: ["Bookmarks Bar/work"],
				excludeTitles: [],
			},
		});

		expect(nodes).toEqual([
			{
				nodeType: "folder",
				title: "Bookmarks Bar",
				url: null,
				children: [
					{
						nodeType: "bookmark",
						title: "Keep",
						url: "https://keep.example",
						children: [],
					},
				],
			},
		]);
	});

	it("previews merge export without deleting unrelated browser children", async () => {
		const browser = fakeBrowser({
			id: "0",
			children: [
				{
					id: "1",
					parentId: "0",
					title: "Bookmarks Bar",
					children: [
						{
							id: "existing",
							parentId: "1",
							title: "Old title",
							url: "https://example.com",
						},
						{
							id: "unrelated",
							parentId: "1",
							title: "Unrelated",
							url: "https://unrelated.example",
						},
					],
				},
			],
		});

		const summary = await previewBrowserTransfer({
			browser,
			mode: "merge_export",
			target: writableTarget("1"),
			selector: selector("library", "root", "1"),
			nodes: [
				{
					nodeType: "bookmark",
					title: "New title",
					url: "https://example.com",
					children: [],
				},
				{
					nodeType: "bookmark",
					title: "Added",
					url: "https://added.example",
					children: [],
				},
			],
		});

		expect(summary.nodesUpdated).toBe(1);
		expect(summary.bookmarksCreated).toBe(1);
		expect(summary.nodesDeleted).toBe(0);
	});

	it("applies overwrite export with removeTree and parent-before-child creation", async () => {
		const calls: string[] = [];
		const browser = fakeBrowser(
			{
				id: "0",
				children: [
					{
						id: "1",
						parentId: "0",
						title: "Bookmarks Bar",
						children: [
							{
								id: "archive",
								parentId: "1",
								title: "Archive",
								children: [
									{
										id: "old",
										parentId: "archive",
										title: "Old",
										url: "https://old.example",
									},
								],
							},
						],
					},
				],
			},
			"Chrome",
			calls,
		);

		const summary = await applyBrowserTransfer({
			browser,
			mode: "overwrite_export",
			target: writableTarget("1"),
			selector: selector("library", "root", "1"),
			confirm: true,
			nodes: [
				{
					nodeType: "folder",
					title: "Imported",
					url: null,
					children: [
						{
							nodeType: "bookmark",
							title: "Example",
							url: "https://example.com",
							children: [],
						},
					],
				},
				{ nodeType: "separator", title: "", url: null, children: [] },
			],
		});

		expect(summary.foldersCreated).toBe(1);
		expect(summary.bookmarksCreated).toBe(1);
		expect(summary.nodesDeleted).toBe(2);
		expect(summary.nodesSkipped).toBe(1);
		expect(calls).toEqual([
			"create:1:Imported",
			"create:created-1:Example",
			"removeTree:archive",
		]);
	});

	it("deletes stale descendants inside matched folders during overwrite export", async () => {
		const calls: string[] = [];
		const browser = fakeBrowser(
			{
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
								title: "Work",
								children: [
									{
										id: "old",
										parentId: "work",
										title: "Old",
										url: "https://old.example",
									},
								],
							},
						],
					},
				],
			},
			"Chrome",
			calls,
		);

		const summary = await applyBrowserTransfer({
			browser,
			mode: "overwrite_export",
			target: writableTarget("1"),
			selector: selector("library", "root", "1"),
			confirm: true,
			nodes: [
				{
					nodeType: "folder",
					title: "Work",
					url: null,
					children: [
						{
							nodeType: "bookmark",
							title: "New",
							url: "https://new.example",
							children: [],
						},
					],
				},
			],
		});

		expect(summary.foldersCreated).toBe(0);
		expect(summary.bookmarksCreated).toBe(1);
		expect(summary.nodesDeleted).toBe(1);
		expect(calls).toEqual(["create:work:New", "remove:old"]);
	});

	it("rejects missing APIs and unwritable root targets with typed errors", async () => {
		await expect(discoverBrowserBookmarkTargets({})).rejects.toMatchObject({
			code: "bookmarks_api_unavailable",
		});
		await expect(
			previewBrowserTransfer({
				browser: fakeBrowser({ id: "0", children: [] }),
				mode: "merge_export",
				target: {
					...writableTarget("0"),
					rootKind: "root",
					canWriteChildren: false,
				},
				selector: selector("library", "root", "0"),
				nodes: [],
			}),
		).rejects.toThrow("selected browser target cannot accept children");
	});
});

function fakeBrowser(
	root: BrowserBookmarkNodeLike,
	name = "Chrome",
	calls: string[] = [],
): BrowserLike {
	let nextId = 1;
	const find = (
		node: BrowserBookmarkNodeLike,
		id: string,
	): BrowserBookmarkNodeLike | null => {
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
		chrome: {},
		runtime: {
			async getBrowserInfo() {
				return { name };
			},
		},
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
				const node: BrowserBookmarkNodeLike = {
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

function writableTarget(id: string) {
	return {
		id,
		parentId: "0",
		title: "Bookmarks Bar",
		rootKind: "toolbar" as const,
		path: "Bookmarks Bar",
		canReadChildren: true,
		canWriteChildren: true,
	};
}

function selector(
	libraryId: string,
	rootNodeId: string,
	browserFolderId: string,
) {
	return {
		libraryId,
		rootNodeId,
		browserFolderId,
		browserFolderPath: "Bookmarks Bar",
		excludeNodeIds: [],
		excludePaths: [],
		excludeTitles: [],
	};
}
