import { LocalApplyError, SyncErrorCode } from "@ethaxon/amagi-app-core/sync";
import { describe, expect, it } from "vitest";
import { applyOperations } from "../tree-writer";
import { bookmark, FakeBookmarks, folder, op } from "./fake-bookmarks.fixture";

describe("applyOperations", () => {
	it("resolves folders it creates on the way and reports their ids", async () => {
		const fake = new FakeBookmarks([
			folder("1", "Bar", [folder("10", "Dev", [bookmark("11")])]),
		]);
		const result = await applyOperations({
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
		await applyOperations({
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
		await applyOperations({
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
		await applyOperations({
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
		await applyOperations({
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
			applyOperations({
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
		const failure = await applyOperations({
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
		const result = await applyOperations({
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
