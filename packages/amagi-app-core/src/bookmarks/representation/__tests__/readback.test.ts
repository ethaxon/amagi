import { describe, expect, it } from "vitest";
import type { BookmarkTransferNode } from "../../../sync/peer-tree";
import {
	BookmarkRepresentation,
	representationForBrowser,
	scopeBookmarkSelection,
	supportsFileSeparators,
} from "../index";
import { compareBookmarkReadback } from "../readback";

function bookmark(url: string, title = "Reference"): BookmarkTransferNode {
	return { nodeType: "bookmark", title, url, children: [] };
}

describe("file target representation", () => {
	it("scopes unsupported shapes without modifying saved selections", () => {
		const selection = {
			excludePaths: ["Work"],
			excludeTitles: [],
			replaceDestination: true,
		};
		const target = representationForBrowser("Edge");
		expect(
			scopeBookmarkSelection({
				selection,
				supportsSeparators: supportsFileSeparators(target),
			}),
		).toEqual({ ...selection, excludeNodeTypes: ["separator"] });
		expect(
			scopeBookmarkSelection({
				selection,
				supportsSeparators: supportsFileSeparators(
					representationForBrowser("Custom"),
				),
			}),
		).toBe(selection);
		expect(selection).not.toHaveProperty("excludeNodeTypes");
	});
	it("only accepts predicted transformations in the selected direction and preserves observed metadata", () => {
		const expected = [bookmark("about:example?q=1")],
			observed = [
				{ ...bookmark("chrome://example/?q=1"), meta: { tags: ["reading"] } },
			];
		expect(
			compareBookmarkReadback({ expected, observed, target: "chromium" }),
		).toEqual({
			status: "projected",
			nodes: [{ ...expected[0], meta: observed[0].meta }],
		});
		expect(
			compareBookmarkReadback({
				expected: observed,
				observed: expected,
				target: "chromium",
			}).status,
		).toBe("mismatch");
		for (const target of [
			BookmarkRepresentation.Firefox,
			BookmarkRepresentation.Safari,
			BookmarkRepresentation.Lossless,
		]) {
			expect(
				compareBookmarkReadback({ expected, observed, target }).status,
			).toBe("mismatch");
		}
		for (const page of ["blank", "srcdoc"]) {
			expect(
				compareBookmarkReadback({
					expected: [bookmark(`about:${page}`)],
					observed: [bookmark(`chrome://${page}/`)],
					target: "chromium",
				}).status,
			).toBe("mismatch");
		}
	});
	it("leaves lossless URLs exact and rejects unrelated changes even on browser targets", () => {
		const expected = [bookmark("https://EXAMPLE.org:443")],
			observed = [bookmark("https://example.org/")];
		expect(
			compareBookmarkReadback({ expected, observed, target: "lossless" })
				.status,
		).toBe("mismatch");
		expect(
			compareBookmarkReadback({ expected, observed, target: "firefox" }).status,
		).toBe("projected");
		expect(
			compareBookmarkReadback({ expected, observed, target: "safari" }).status,
		).toBe("mismatch");
		expect(
			compareBookmarkReadback({
				expected,
				observed: expected,
				target: "safari",
			}).status,
		).toBe("exact");
		expect(
			compareBookmarkReadback({
				expected,
				observed: [bookmark("https://example.org/?x")],
				target: "safari",
			}).status,
		).toBe("mismatch");
	});
	it("blocks collisions between different original URLs while retaining genuine duplicates", () => {
		const original = bookmark("about:example"),
			native = bookmark("chrome://example/");
		const observed = [native, native],
			target = "chromium";
		expect(
			compareBookmarkReadback({
				expected: [original, native],
				observed,
				target,
			}).status,
		).toBe("ambiguous");
		expect(
			compareBookmarkReadback({ expected: observed, observed, target }).status,
		).toBe("exact");
		expect(
			compareBookmarkReadback({
				expected: [original, original],
				observed,
				target,
			}).status,
		).toBe("projected");
		const distinct = { ...native, title: "Second" };
		expect(
			compareBookmarkReadback({
				expected: [original, distinct],
				observed: [native, distinct],
				target,
			}).status,
		).toBe("projected");
	});
	it("rejects missing separators, changed titles, wrappers and reordered children", () => {
		const first = bookmark("https://example.org"),
			second = bookmark("https://example.net");
		const separator: BookmarkTransferNode = {
			nodeType: "separator",
			title: "",
			url: null,
			children: [],
		};
		const expected = [first, separator, second];
		const wrapper: BookmarkTransferNode = {
			nodeType: "folder",
			title: "Imported",
			url: null,
			children: expected,
		};
		for (const observed of [
			[first, second],
			[{ ...first, title: "Changed" }, separator, second],
			[wrapper],
			[second, separator, first],
		]) {
			expect(
				compareBookmarkReadback({ expected, observed, target: "chromium" })
					.status,
			).toBe("mismatch");
		}
	});
});
