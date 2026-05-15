import type { LocalApplyOp } from "@ethaxon/amagi-sync-client";
import { describe, expect, it } from "vitest";

import { createWebExtBookmarkAdapter } from "../index";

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
