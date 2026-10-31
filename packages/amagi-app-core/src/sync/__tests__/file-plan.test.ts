import { expect, it } from "vitest";
import { defaultWritePolicy } from "../../bookmarks/write-policy";
import { scopeFileObservation } from "../file-bookmark-sync";
import { filePlanSettings } from "../file-plan";

it("locks applied writeback to its saved policy and invalidates a draft when the input changes", () => {
	const writePolicy = defaultWritePolicy("chrome");
	writePolicy.preferences.skipSeparators = false;
	const plan = { status: "ready", direction: "pull", writePolicy } as const;
	const options = {
		plan,
		direction: "pull",
		peerId: "peer",
		hasInput: false,
		suggestedTarget: "safari",
		override: null,
	} as const;
	expect(filePlanSettings(options).previewMatches).toBe(true);
	expect(filePlanSettings({ ...options, hasInput: true }).previewMatches).toBe(
		false,
	);
	expect(
		filePlanSettings({ ...options, override: defaultWritePolicy("chrome") })
			.previewMatches,
	).toBe(false);
	expect(
		filePlanSettings({
			...options,
			direction: "push",
			override: defaultWritePolicy("firefox"),
			plan: { ...plan, status: "applied" },
		}),
	).toMatchObject({ writing: true, policy: writePolicy });
});
it("only unwraps a single folder and preserves decoding warnings", () => {
	const folder = {
		nodeType: "folder",
		title: "Wrapper",
		url: null,
		children: [],
	} as const;
	const observation = {
		nodes: [{ ...folder, children: [] }],
		warnings: ["partial"],
	};
	expect(scopeFileObservation({ observation, unwrap: true })).toEqual({
		nodes: [],
		warnings: ["partial"],
	});
	expect(() =>
		scopeFileObservation({
			observation: {
				...observation,
				nodes: [...observation.nodes, ...observation.nodes],
			},
			unwrap: true,
		}),
	).toThrow("invalidWrapper");
});
