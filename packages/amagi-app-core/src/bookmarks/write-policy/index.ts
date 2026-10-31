import type { SyncDirection, SyncSelection } from "../../sync/preset";
import type { LocalNodeSnapshot } from "../../sync/protocol";
import {
	BookmarkRepresentation,
	representationForBrowser,
} from "../representation";
import {
	assessBookmarkStructure,
	constrainBookmarkWrites,
} from "./constraints";

export * from "./constraints";

export function supportsFileSeparators(target: BookmarkRepresentation) {
	return (
		target === BookmarkRepresentation.Lossless ||
		target === BookmarkRepresentation.Firefox
	);
}

export const BookmarkWriteTarget = {
	Generic: "generic",
	Chrome: "chrome",
	Edge: "edge",
	Firefox: "firefox",
	Safari: "safari",
	Custom: "custom",
} as const;
export type BookmarkWriteTarget =
	(typeof BookmarkWriteTarget)[keyof typeof BookmarkWriteTarget];

export const BookmarkFolderRole = {
	Toolbar: "toolbar",
	Other: "other",
	Mobile: "mobile",
	Menu: "menu",
	Favorites: "favorites",
} as const;
export type BookmarkFolderRole =
	(typeof BookmarkFolderRole)[keyof typeof BookmarkFolderRole];

export interface BookmarkWritePreferences {
	protectFolders: boolean;
	lockRoot: boolean;
	skipSeparators: boolean;
	projectUrls: boolean;
}

export interface BookmarkWritePolicy {
	target: BookmarkWriteTarget;
	preferences: BookmarkWritePreferences;
	folderRoles: Record<string, BookmarkFolderRole>;
}

export function writeTargetForBrowser(
	browser?: string | null,
): BookmarkWriteTarget {
	const name = browser?.trim().toLowerCase();
	if (name === "edge" || name === "microsoft edge")
		return BookmarkWriteTarget.Edge;
	if (name === "chrome" || name === "chromium" || name === "google chrome")
		return BookmarkWriteTarget.Chrome;
	if (name === "firefox") return BookmarkWriteTarget.Firefox;
	if (name === "safari") return BookmarkWriteTarget.Safari;
	return BookmarkWriteTarget.Generic;
}
export function bookmarkImportBehavior(target: BookmarkWriteTarget) {
	const representation = representationForBrowser(target);
	return {
		representation,
		mayAppend: representation === BookmarkRepresentation.Chromium,
		projectsUrls:
			representation === BookmarkRepresentation.Chromium ||
			representation === BookmarkRepresentation.Firefox,
		supportsSeparators: supportsFileSeparators(representation),
	};
}

export function defaultWritePolicy(
	target: BookmarkWriteTarget,
): BookmarkWritePolicy {
	const behavior = bookmarkImportBehavior(target);
	return {
		target,
		folderRoles: {},
		preferences: {
			protectFolders: target !== BookmarkWriteTarget.Generic,
			// A file may contain loose bookmarks, even if it came from a browser.
			lockRoot: false,
			skipSeparators: !behavior.supportsSeparators,
			projectUrls: behavior.projectsUrls,
		},
	};
}

export function writeRepresentation(policy: BookmarkWritePolicy) {
	return policy.preferences.projectUrls
		? representationForBrowser(policy.target)
		: BookmarkRepresentation.Lossless;
}

export function assessFileWrites(options: {
	policy: BookmarkWritePolicy;
	direction: SyncDirection;
	anchorId: string;
	nodes: readonly LocalNodeSnapshot[];
	selection: SyncSelection;
}) {
	const { preferences, folderRoles } = options.policy;
	if (options.direction === "push") return options.selection;
	const constraints = assessBookmarkStructure({
		anchorId: options.anchorId,
		lockRoot: preferences.lockRoot,
		nodes: options.nodes.map((node) => ({
			id: node.clientExternalId,
			parentId: node.parentClientExternalId,
			folder: node.nodeType === "folder",
			fixed:
				preferences.protectFolders &&
				Object.hasOwn(folderRoles, node.clientExternalId),
		})),
	});
	return constrainBookmarkWrites({
		constraints,
		selection: options.selection,
		skipSeparators: preferences.skipSeparators,
	});
}
