import type { LocalMergePlan } from "../../sync/local-bookmark-sync";
import { SyncDirection, type SyncSelection } from "../../sync/preset";
import {
	LocalNodeType,
	MergeItemAction,
	type SyncMergePlanResponse,
} from "../../sync/protocol";

export const BookmarkRepresentation = {
	Lossless: "lossless",
	Chromium: "chromium",
	Firefox: "firefox",
	Safari: "safari",
} as const;
export type BookmarkRepresentation =
	(typeof BookmarkRepresentation)[keyof typeof BookmarkRepresentation];

export function representationForBrowser(
	declaredBrowser?: string | null,
): BookmarkRepresentation {
	switch (declaredBrowser?.trim().toLowerCase()) {
		case "chrome":
		case "chromium":
		case "edge":
			return BookmarkRepresentation.Chromium;
		case "firefox":
			return BookmarkRepresentation.Firefox;
		case "safari":
			return BookmarkRepresentation.Safari;
		default:
			return BookmarkRepresentation.Lossless;
	}
}

export function supportsFileSeparators(target: BookmarkRepresentation) {
	return (
		target === BookmarkRepresentation.Lossless ||
		target === BookmarkRepresentation.Firefox
	);
}

/** A native API can report its actual support independently of the file target. */
export function scopeBookmarkSelection({
	selection,
	supportsSeparators,
}: {
	selection?: SyncSelection;
	supportsSeparators: boolean;
}): SyncSelection | undefined {
	if (supportsSeparators) return selection;
	return {
		excludePaths: [],
		excludeTitles: [],
		replaceDestination: false,
		...selection,
		excludeNodeTypes: [
			...new Set([
				...(selection?.excludeNodeTypes ?? []),
				LocalNodeType.Separator,
			]),
		],
	};
}

export function projectedBookmarkUrl({
	url,
	target,
}: {
	url: string;
	target: BookmarkRepresentation;
}): string | undefined {
	// Safari preserves the URL spelling in Netscape HTML, including host case and explicit ports.
	if (
		target === BookmarkRepresentation.Lossless ||
		target === BookmarkRepresentation.Safari
	)
		return;
	if (/^https?:/iu.test(url) && URL.canParse(url)) {
		const native = new URL(url).href;
		return native === url ? undefined : native;
	}
	if (target !== BookmarkRepresentation.Chromium) return;
	const match = /^about:([a-z0-9._-]+)([/?#].*)?$/iu.exec(url);
	if (!match) return;
	const page = match[1].toLowerCase();
	if (page === "blank" || page === "srcdoc") return;
	const tail = match[2] ?? "";
	const native = `chrome://${page}${tail.startsWith("/") ? "" : "/"}${tail}`;
	return URL.canParse(native) ? new URL(native).href : undefined;
}

export function previewBookmarkUrls({
	plan,
	target,
	wholeTree = false,
}: {
	wholeTree?: boolean;
	plan: SyncMergePlanResponse;
	target: BookmarkRepresentation;
}): LocalMergePlan {
	if (
		target === BookmarkRepresentation.Lossless ||
		plan.direction === SyncDirection.Push
	)
		return plan;
	return {
		...plan,
		items: plan.items.map((item) => {
			if (
				!item.mergedUrl ||
				(!wholeTree &&
					(item.localState?.url === item.mergedUrl ||
						item.action === MergeItemAction.Unchanged ||
						item.action === MergeItemAction.MatchOnly)) ||
				item.action === MergeItemAction.Conflict ||
				item.action === MergeItemAction.PullDelete ||
				item.action === MergeItemAction.PushDelete
			)
				return item;
			const projectedLocalUrl = projectedBookmarkUrl({
				url: item.mergedUrl,
				target,
			});
			return projectedLocalUrl ? { ...item, projectedLocalUrl } : item;
		}),
	};
}
