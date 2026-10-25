import { describe, expect, it } from "vitest";

import { type LocalApplyOp, orderLocalOperations } from "../index";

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

describe("orderLocalOperations", () => {
	it("creates, updates, moves, then deletes, each parent first", () => {
		const ordered = orderLocalOperations([
			op({ kind: "delete", serverNodeId: "d", clientExternalId: "4" }),
			op({ kind: "move", serverNodeId: "m", clientExternalId: "3" }),
			op({
				kind: "create",
				serverNodeId: "leaf",
				parentServerNodeId: "inner",
			}),
			op({ kind: "update", serverNodeId: "u", clientExternalId: "2" }),
			op({
				kind: "create",
				serverNodeId: "inner",
				nodeType: "folder",
				parentServerNodeId: "outer",
				targetIndex: 1,
			}),
			op({
				kind: "create",
				serverNodeId: "outer",
				nodeType: "folder",
				targetIndex: 5,
			}),
		]);
		expect(ordered.map((entry) => entry.serverNodeId)).toEqual([
			"outer",
			"inner",
			"leaf",
			"u",
			"m",
			"d",
		]);
	});

	it("keeps the server's order, which its target indexes count on", () => {
		const ops = [3, 0, 1].map((targetIndex) =>
			op({
				kind: "move",
				serverNodeId: `m${targetIndex}`,
				clientExternalId: `1${targetIndex}`,
				targetIndex,
			}),
		);
		expect(orderLocalOperations(ops)).toEqual(ops);
	});

	it("refuses a plan whose folders contain each other", () => {
		expect(() =>
			orderLocalOperations([
				op({ kind: "create", serverNodeId: "a", parentServerNodeId: "b" }),
				op({ kind: "create", serverNodeId: "b", parentServerNodeId: "a" }),
			]),
		).toThrow("inside itself");
	});
});
