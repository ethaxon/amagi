import {
	LocalApplyError,
	type LocalApplyOp,
	SyncErrorCode,
} from "@ethaxon/amagi-app-core/sync";
import { describe, expect, it } from "vitest";
import {
	applyLocalPlan,
	createBookmarkAdapter,
	extractLocalSubtree,
} from "../adapter";
import { bookmark, FakeBookmarks, folder } from "./fake-bookmarks.fixture";

function op(
	overrides: Partial<LocalApplyOp> &
		Pick<LocalApplyOp, "kind" | "serverNodeId">,
): LocalApplyOp {
	return {
		opId: `op:${overrides.kind}:${overrides.serverNodeId}`,
		phase: 1,
		clientExternalId: null,
		parentServerNodeId: null,
		parentClientExternalId: null,
		nodeType: "bookmark",
		title: overrides.serverNodeId,
		url:
			overrides.nodeType === "folder"
				? null
				: `https://${overrides.serverNodeId}.example/`,
		targetIndex: 0,
		...overrides,
	};
}

describe("extractLocalSubtree", () => {
	it("lists what is below the anchor, parents first, with sibling indexes", async () => {
		const fake = new FakeBookmarks([
			folder("1", "Bar", [
				folder("10", "Dev", [bookmark("11", "Rust"), { id: "12", title: "" }]),
				bookmark("13", "News"),
			]),
			folder("2", "Other", [bookmark("20")]),
		]);
		expect(
			await extractLocalSubtree({
				browser: fake.browser,
				localAnchorExternalId: "1",
			}),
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
			await extractLocalSubtree({
				browser: fake.browser,
				localAnchorExternalId: "1",
			}),
		).toMatchObject([{ nodeType: "separator", url: null }]);
	});

	it.each(["404", "10"])("rejects %s, which is no folder", async (id) => {
		const fake = new FakeBookmarks([folder("1", "Bar", [bookmark("10")])]);
		await expect(
			extractLocalSubtree({
				browser: fake.browser,
				localAnchorExternalId: id,
			}),
		).rejects.toMatchObject({ code: SyncErrorCode.LocalAnchorNotFound });
	});
});

describe("applyLocalPlan", () => {
	it("resolves folders it creates on the way and reports their ids", async () => {
		const fake = new FakeBookmarks([
			folder("1", "Bar", [folder("10", "Dev", [bookmark("11")])]),
		]);
		const result = await applyLocalPlan({
			browser: fake.browser,
			localAnchorExternalId: "1",
			ops: [
				// Into a folder that is created further down the list.
				op({
					kind: "move",
					serverNodeId: "s11",
					clientExternalId: "11",
					parentServerNodeId: "inner",
					targetIndex: 1,
				}),
				op({
					kind: "create",
					serverNodeId: "leaf",
					title: "Leaf",
					parentServerNodeId: "inner",
					targetIndex: 0,
				}),
				op({
					kind: "create",
					serverNodeId: "inner",
					title: "Inner",
					nodeType: "folder",
					parentServerNodeId: "outer",
				}),
				op({
					kind: "create",
					serverNodeId: "outer",
					title: "Outer",
					nodeType: "folder",
					// Past the end until later changes land.
					targetIndex: 7,
				}),
				op({
					kind: "update",
					serverNodeId: "s10",
					clientExternalId: "10",
					nodeType: "folder",
					title: "Development",
				}),
			],
		});
		expect(fake.outline("1")).toBe("Development[],Outer[Inner[Leaf,11]]");
		expect(result.localCreatedMappings).toEqual([
			{ serverNodeId: "outer", clientExternalId: "900" },
			{ serverNodeId: "inner", clientExternalId: "901" },
			{ serverNodeId: "leaf", clientExternalId: "902" },
		]);
	});

	it("flattens a wrapper: moves its contents out before deleting it", async () => {
		const fake = new FakeBookmarks([
			folder("1", "Bar", [
				folder("10", "Wrapper", [folder("11", "Dev"), bookmark("12")]),
			]),
		]);
		await applyLocalPlan({
			browser: fake.browser,
			localAnchorExternalId: "1",
			knownMappings: [{ serverNodeId: "root", clientExternalId: "1" }],
			ops: [
				op({
					kind: "delete",
					serverNodeId: "wrapper",
					clientExternalId: "10",
					nodeType: "folder",
				}),
				op({
					kind: "move",
					serverNodeId: "s12",
					clientExternalId: "12",
					parentServerNodeId: "root",
					targetIndex: 1,
				}),
				op({
					kind: "move",
					serverNodeId: "s11",
					clientExternalId: "11",
					nodeType: "folder",
					parentServerNodeId: "root",
					targetIndex: 0,
				}),
			],
		});
		expect(fake.outline("1")).toBe("Dev[],12");
		expect(fake.calls.at(-1)).toBe("removeTree 10");
	});

	it("moves a folder out before its former parent moves into it", async () => {
		const fake = new FakeBookmarks([
			folder("1", "Bar", [folder("10", "A", [folder("11", "B")])]),
		]);
		await applyLocalPlan({
			browser: fake.browser,
			localAnchorExternalId: "1",
			ops: [
				op({
					kind: "move",
					serverNodeId: "a",
					clientExternalId: "10",
					nodeType: "folder",
					parentClientExternalId: "11",
				}),
				op({
					kind: "move",
					serverNodeId: "b",
					clientExternalId: "11",
					nodeType: "folder",
					parentClientExternalId: "1",
				}),
			],
		});
		expect(fake.outline("1")).toBe("B[A[]]");
	});

	it("moves down inside one folder to exactly the target position", async () => {
		const fake = new FakeBookmarks([
			folder("1", "Bar", [bookmark("10"), bookmark("11"), bookmark("12")]),
		]);
		await applyLocalPlan({
			browser: fake.browser,
			localAnchorExternalId: "1",
			ops: [
				op({
					kind: "move",
					serverNodeId: "a",
					clientExternalId: "10",
					targetIndex: 1,
				}),
			],
		});
		expect(fake.outline("1")).toBe("11,10,12");
	});

	it("deletes a folder once, and passes over what went with it", async () => {
		const fake = new FakeBookmarks([
			folder("1", "Bar", [
				folder("10", "Old", [bookmark("11")]),
				bookmark("12"),
			]),
		]);
		await applyLocalPlan({
			browser: fake.browser,
			localAnchorExternalId: "1",
			ops: [
				op({
					kind: "delete",
					serverNodeId: "leaf",
					clientExternalId: "11",
					parentServerNodeId: "old",
				}),
				op({
					kind: "delete",
					serverNodeId: "old",
					clientExternalId: "10",
					nodeType: "folder",
				}),
				op({ kind: "delete", serverNodeId: "x", clientExternalId: "12" }),
			],
		});
		expect(fake.outline("1")).toBe("");
		expect(fake.calls).toEqual(["removeTree 10", "remove 12"]);
	});

	it("leaves separators out where the browser has none", async () => {
		const fake = new FakeBookmarks([folder("1", "Bar")]);
		const result = await applyLocalPlan({
			browser: fake.browser,
			localAnchorExternalId: "1",
			ops: [
				op({ kind: "create", serverNodeId: "line", nodeType: "separator" }),
			],
		});
		expect(fake.calls).toEqual([]);
		expect(result.localCreatedMappings).toEqual([]);
	});

	it("goes on after a separator it left out, without a gap", async () => {
		const fake = new FakeBookmarks([folder("1", "Bar", [bookmark("10")])]);
		const ops = [
			op({
				kind: "create",
				serverNodeId: "line",
				nodeType: "separator",
				title: "",
				url: null,
				targetIndex: 1,
			}),
			op({
				kind: "create",
				serverNodeId: "after",
				title: "After",
				targetIndex: 2,
			}),
		];
		const first = await applyLocalPlan({
			browser: fake.browser,
			localAnchorExternalId: "1",
			ops,
		});
		expect(fake.outline("1")).toBe("10,After");
		expect(first.localCreatedMappings).toEqual([
			{ serverNodeId: "after", clientExternalId: "900" },
		]);
		// A retry, as after an acknowledgement that failed, adds nothing.
		const again = await applyLocalPlan({
			browser: fake.browser,
			localAnchorExternalId: "1",
			ops,
			completedMappings: first.localCreatedMappings,
		});
		expect(again).toEqual(first);
		expect(fake.outline("1")).toBe("10,After");
	});

	it.each([
		{
			name: "a parent that is gone",
			bad: op({
				kind: "create",
				serverNodeId: "bad",
				parentClientExternalId: "404",
			}),
		},
		{
			name: "a parent nothing maps to",
			bad: op({
				kind: "create",
				serverNodeId: "bad",
				parentServerNodeId: "unknown",
			}),
		},
		{
			name: "a bookmark that is gone",
			bad: op({ kind: "update", serverNodeId: "bad", clientExternalId: "404" }),
		},
	])("writes nothing when the plan names $name", async ({ bad }) => {
		const fake = new FakeBookmarks([folder("1", "Bar")]);
		await expect(
			applyLocalPlan({
				browser: fake.browser,
				localAnchorExternalId: "1",
				ops: [op({ kind: "create", serverNodeId: "good" }), bad],
			}),
		).rejects.toMatchObject({ code: SyncErrorCode.InvalidLocalPlan });
		expect(fake.calls).toEqual([]);
	});

	it("reports what was created before a failure, and a retry does not repeat it", async () => {
		const fake = new FakeBookmarks([folder("1", "Bar", [bookmark("10")])]);
		const ops = [
			op({
				kind: "create",
				serverNodeId: "dir",
				title: "Dir",
				nodeType: "folder",
				targetIndex: 1,
			}),
			op({
				kind: "create",
				serverNodeId: "leaf",
				title: "Leaf",
				parentServerNodeId: "dir",
			}),
		];
		fake.failOn = "create Leaf";
		const failure = await applyLocalPlan({
			browser: fake.browser,
			localAnchorExternalId: "1",
			ops,
		}).catch((error: unknown) => error);
		if (!(failure instanceof LocalApplyError)) {
			throw new Error("expected a local apply error");
		}
		expect(failure.localCreatedMappings).toEqual([
			{ serverNodeId: "dir", clientExternalId: "900" },
		]);

		fake.failOn = null;
		const result = await applyLocalPlan({
			browser: fake.browser,
			localAnchorExternalId: "1",
			ops,
			completedMappings: failure.localCreatedMappings,
		});
		expect(fake.outline("1")).toBe("10,Dir[Leaf]");
		expect(result.localCreatedMappings).toEqual([
			{ serverNodeId: "dir", clientExternalId: "900" },
			{ serverNodeId: "leaf", clientExternalId: "901" },
		]);
	});
});

describe("createBookmarkAdapter", () => {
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
		const adapter = createBookmarkAdapter({ browser: fake.browser });
		expect(
			(await adapter.loadSubtree({ localAnchorExternalId: "1" })).map(
				(node) => node.clientExternalId,
			),
		).toEqual(["10", "11", "12", "13"]);

		const result = await adapter.applyLocalPlan({
			localAnchorExternalId: "1",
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
		const adapter = createBookmarkAdapter({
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
		await adapter.applyLocalPlan({
			localAnchorExternalId: "1",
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
