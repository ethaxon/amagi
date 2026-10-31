import { createMemoryStorageArea } from "@ethaxon/amagi-app-core/storage";
import { SyncErrorCode } from "@ethaxon/amagi-app-core/sync";
import { describe, expect, it } from "vitest";
import { createBookmarkTreeAccessForWebExtension } from "../tree-access";
import { bookmark, FakeBookmarks, folder, op } from "./fake-bookmarks.fixture";

describe("createBookmarkTreeAccessForWebExtension", () => {
	it("adds only unavailable node types to the requested scope without changing the preset", () => {
		const browser = new FakeBookmarks([]).browser;
		const bookmarkTree = createBookmarkTreeAccessForWebExtension({
			browser,
			storage: createMemoryStorageArea(),
		});
		const preset = {
			excludePaths: ["Archive"],
			excludeTitles: ["Private"],
			replaceDestination: true,
			excludeNodeTypes: ["bookmark" as const],
		};
		expect(bookmarkTree.constrainSelection(preset)).toEqual({
			...preset,
			excludeNodeTypes: ["bookmark", "separator"],
		});
		if (!browser.bookmarks) throw new Error("Missing fake bookmarks");
		browser.bookmarks.BookmarkTreeNodeType = { SEPARATOR: "separator" };
		expect(bookmarkTree.constrainSelection(preset)?.excludeNodeTypes).toEqual([
			"bookmark",
		]);
	});
	it("loads bookmark tree without the browser root wrapper", async () => {
		const bookmarkTree = createBookmarkTreeAccessForWebExtension({
			storage: createMemoryStorageArea(),
			browser: new FakeBookmarks([
				folder("1", "Bookmarks Bar", [
					{ id: "2", title: "Example", url: "https://example.com" },
					{ id: "3", type: "separator", url: "place:separator" },
				]),
			]).browser,
		});

		expect(await bookmarkTree.readTree({ bindings: [] })).toMatchObject({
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

	it("protects root containers and managed descendants before the first write", async () => {
		const fake = new FakeBookmarks([
			folder("1", "Bar"),
			{
				...folder("2", "Managed", [folder("3", "Policy")]),
				unmodifiable: "managed",
			},
		]);
		const bookmarkTree = createBookmarkTreeAccessForWebExtension({
			browser: fake.browser,
			storage: createMemoryStorageArea(),
		});
		const binding = {
			id: "binding",
			remoteSubtreeRootId: "root",
			localAnchorExternalId: "0",
		};
		const observed = await bookmarkTree.readSubtree(binding);
		expect(observed.writeConstraints).toEqual({
			fixedNodeIds: ["1", "2", "3"],
			lockedParentIds: ["0", "2", "3"],
		});
		const create = op({
			kind: "create",
			serverNodeId: "valid",
			parentClientExternalId: "1",
		});
		for (const blocked of [
			op({ kind: "create", serverNodeId: "at-root" }),
			op({
				kind: "create",
				serverNodeId: "managed",
				parentClientExternalId: "3",
			}),
			...(["update", "delete", "move"] as const).map((kind) =>
				op({
					kind,
					serverNodeId: "fixed",
					clientExternalId: "1",
					nodeType: "folder",
					parentClientExternalId: "2",
				}),
			),
		]) {
			await expect(
				bookmarkTree.applyOperations({ binding, ops: [create, blocked] }),
			).rejects.toMatchObject({ code: SyncErrorCode.InvalidLocalPlan });
			expect(fake.calls).toEqual([]);
		}
		await bookmarkTree.applyOperations({ binding, ops: [create] });
		expect(fake.outline("1")).toBe("valid");
	});

	it("reads and changes one linked folder through the bookmarks API", async () => {
		const fake = new FakeBookmarks([
			folder("1", "Bar", [
				folder("10", "Dev"),
				bookmark("11"),
				bookmark("12"),
				bookmark("13"),
			]),
			folder("2", "Other", [bookmark("20")]),
		]);
		const bookmarkTree = createBookmarkTreeAccessForWebExtension({
			storage: createMemoryStorageArea(),
			browser: fake.browser,
		});
		expect(
			(
				await bookmarkTree.readSubtree({
					id: "binding",
					remoteSubtreeRootId: "root",
					localAnchorExternalId: "1",
				})
			).nodes.map((node) => node.clientExternalId),
		).toEqual(["10", "11", "12", "13"]);

		const result = await bookmarkTree.applyOperations({
			binding: {
				id: "binding",
				remoteSubtreeRootId: "root",
				localAnchorExternalId: "1",
			},
			ops: [
				op({ kind: "delete", serverNodeId: "s13", clientExternalId: "13" }),
				op({
					kind: "move",
					serverNodeId: "s12",
					clientExternalId: "12",
					parentClientExternalId: "10",
				}),
				op({
					kind: "update",
					serverNodeId: "s11",
					clientExternalId: "11",
					title: "Renamed",
				}),
				op({ kind: "create", serverNodeId: "new", title: "New" }),
			],
		});
		expect(fake.outline("1")).toBe("New,Dev[12],Renamed");
		expect(fake.outline("2")).toBe("20");
		expect(result.localCreatedMappings).toEqual([
			{ serverNodeId: "new", clientExternalId: "900" },
		]);
	});

	it("deletes a folder with remove where there is no removeTree", async () => {
		const fake = new FakeBookmarks([folder("1", "Bar", [folder("10", "Old")])]);
		const { bookmarks } = fake.browser;
		if (!bookmarks) {
			throw new Error("expected a bookmarks API");
		}
		const bookmarkTree = createBookmarkTreeAccessForWebExtension({
			storage: createMemoryStorageArea(),
			browser: {
				...fake.browser,
				bookmarks: {
					...bookmarks,
					getTree: () => bookmarks.getTree(),
					removeTree: undefined,
					remove: async (id) => {
						fake.calls.push(`remove ${id}`);
					},
				},
			},
		});
		await bookmarkTree.applyOperations({
			binding: {
				id: "binding",
				remoteSubtreeRootId: "root",
				localAnchorExternalId: "1",
			},
			ops: [
				op({
					kind: "delete",
					serverNodeId: "old",
					clientExternalId: "10",
					nodeType: "folder",
				}),
			],
		});
		expect(fake.calls).toEqual(["remove 10"]);
	});
});
