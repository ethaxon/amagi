import type { LocalBookmarkCapabilities } from "@ethaxon/amagi-app-core/sync";
import type { BookmarkAccess } from "./api";
export function bookmarkCapabilities({
	bookmarks,
}: BookmarkAccess): LocalBookmarkCapabilities {
	return {
		canReadBookmarks: typeof bookmarks?.getTree === "function",
		canWriteBookmarks:
			typeof bookmarks?.create === "function" &&
			typeof bookmarks.update === "function" &&
			typeof bookmarks.move === "function" &&
			(typeof bookmarks.remove === "function" ||
				typeof bookmarks.removeTree === "function"),
		canCreateSeparators:
			bookmarks?.BookmarkTreeNodeType?.SEPARATOR !== undefined,
	};
}
