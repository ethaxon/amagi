import type { BookmarkTransferNode } from "../../sync/peer-tree";
import { type BookmarkRepresentation, projectedBookmarkUrl } from "./index";

export const BookmarkReadback = {
	Exact: "exact",
	Projected: "projected",
	Ambiguous: "ambiguous",
	Mismatch: "mismatch",
} as const;
export type BookmarkReadback =
	(typeof BookmarkReadback)[keyof typeof BookmarkReadback];

/** A file has no stable native IDs. Only justify changes in the forward direction,
 * at the expected position, and reject distinct originals that became indistinguishable. */
export function compareBookmarkReadback({
	expected,
	observed,
	target,
}: {
	expected: readonly BookmarkTransferNode[];
	observed: readonly BookmarkTransferNode[];
	target: BookmarkRepresentation;
}):
	| {
			status: typeof BookmarkReadback.Exact | typeof BookmarkReadback.Projected;
			nodes: readonly BookmarkTransferNode[];
	  }
	| {
			status:
				| typeof BookmarkReadback.Mismatch
				| typeof BookmarkReadback.Ambiguous;
	  } {
	let converted = false;
	let ambiguous = false;
	const originals = new Map<string, string>();
	function visit(
		before: readonly BookmarkTransferNode[],
		after: readonly BookmarkTransferNode[],
		path: string[],
	): boolean {
		if (before.length !== after.length) return false;
		for (const [index, node] of before.entries()) {
			const actual = after[index];
			if (
				node.nodeType !== actual.nodeType ||
				node.title !== actual.title ||
				(node.folderRole && node.folderRole !== actual.folderRole)
			)
				return false;
			if (node.url !== actual.url) {
				if (
					!node.url ||
					!actual.url ||
					projectedBookmarkUrl({ url: node.url, target }) !== actual.url
				)
					return false;
				converted = true;
			}
			if (node.url && actual.url) {
				const key = JSON.stringify([...path, node.title, actual.url]);
				const previous = originals.get(key);
				if (previous !== undefined && previous !== node.url) ambiguous = true;
				originals.set(key, node.url);
			}
			if (
				(node.children.length || actual.children.length) &&
				!visit(node.children, actual.children, [...path, node.title])
			)
				return false;
		}
		return true;
	}
	function restored(
		before: readonly BookmarkTransferNode[],
		after: readonly BookmarkTransferNode[],
	): BookmarkTransferNode[] {
		return after.map((node, i) => ({
			...node,
			url: before[i].url,
			children: restored(before[i].children, node.children),
		}));
	}
	if (!visit(expected, observed, []))
		return { status: BookmarkReadback.Mismatch };
	if (ambiguous) return { status: BookmarkReadback.Ambiguous };
	return converted
		? {
				status: BookmarkReadback.Projected,
				nodes: restored(expected, observed),
			}
		: { status: BookmarkReadback.Exact, nodes: observed };
}
