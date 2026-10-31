import type { WebExtensionBookmarksApiProvider } from "./webextension-api";
export function bookmarkCapabilities({
	bookmarks,
}: WebExtensionBookmarksApiProvider) {
	return {
		canReadBookmarks: typeof bookmarks?.getTree === "function",
		canWriteBookmarks:
			typeof bookmarks?.create === "function" &&
			typeof bookmarks.update === "function" &&
			typeof bookmarks.move === "function" &&
			(typeof bookmarks.remove === "function" ||
				typeof bookmarks.removeTree === "function"),
	};
}

export function supportsSeparators(browser: WebExtensionBookmarksApiProvider) {
	return browser.bookmarks?.BookmarkTreeNodeType?.SEPARATOR !== undefined;
}
