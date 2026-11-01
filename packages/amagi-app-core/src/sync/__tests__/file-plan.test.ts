import { expect, it } from "vitest";
import { defaultWritePolicy } from "../../bookmarks/write-policy";
import { scopeFileObservation } from "../file-bookmark-sync";
import { filePlanSettings, matchesFilePreview } from "../file-plan";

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
	expect(filePlanSettings(options).writePolicyMatches).toBe(true);
	expect(
		filePlanSettings({ ...options, hasInput: true }).writePolicyMatches,
	).toBe(false);
	expect(
		filePlanSettings({ ...options, override: defaultWritePolicy("chrome") })
			.writePolicyMatches,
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

it("only reuses the referenced file preview with the exact selection, revision and formats", () => {
	const selection = {
		excludePaths: ["private"],
		excludeTitles: [],
		replaceDestination: false,
	};
	const plan = {
		planId: "p",
		bindingId: "b",
		status: "ready" as const,
		remoteClock: 5,
		expiresAt: "2999-01-01T00:00:00Z",
	};
	const inputs = {
		selection,
		inputFormat: "tree_json",
		outputFormat: "netscape_html" as const,
	};
	const reference = { ...inputs, planId: "p", bindingId: "b", remoteClock: 5 };
	const current = { plan, reference, ...inputs };
	expect(matchesFilePreview(current)).toBe(true);
	for (const change of [
		{ planId: "newer" },
		{ bindingId: "another" },
		{ remoteClock: 6 },
		{ expiresAt: "2000-01-01T00:00:00Z" },
		{ status: "applied" as const },
	]) {
		expect(
			matchesFilePreview({ ...current, plan: { ...plan, ...change } }),
		).toBe(false);
	}
	expect(matchesFilePreview({ ...current, reference: null })).toBe(false);
	expect(
		matchesFilePreview({
			...current,
			selection: { ...selection, replaceDestination: true },
		}),
	).toBe(false);
	expect(
		matchesFilePreview({
			...current,
			selection: { ...selection, excludePaths: [] },
		}),
	).toBe(false);
	expect(matchesFilePreview({ ...current, inputFormat: "netscape_html" })).toBe(
		false,
	);
});
