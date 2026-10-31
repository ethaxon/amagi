import { SyncDomainError, SyncErrorCode } from "@ethaxon/amagi-app-core/sync";

export interface WebExtensionBookmarkNode {
	id: string;
	parentId?: string;
	index?: number;
	title?: string;
	dateAdded?: number;
	url?: string;
	/** Chromium exposes the role independently of the localized title. */
	folderType?: string;
	unmodifiable?: string;
	/** Firefox only. */
	type?: string;
	children?: WebExtensionBookmarkNode[];
}

export interface WebExtensionBookmarksApi {
	getTree(): Promise<WebExtensionBookmarkNode[]>;
	getSubTree?(id: string): Promise<WebExtensionBookmarkNode[]>;
	create(details: {
		parentId?: string;
		index?: number;
		title?: string;
		url?: string;
		/** Firefox only. */
		type?: "separator";
	}): Promise<WebExtensionBookmarkNode>;
	update(
		id: string,
		changes: { title?: string; url?: string },
	): Promise<WebExtensionBookmarkNode>;
	move(
		id: string,
		destination: { parentId?: string; index?: number },
	): Promise<WebExtensionBookmarkNode>;
	remove?(id: string): Promise<void>;
	removeTree?(id: string): Promise<void>;
	/** Present where the browser has separators, which is Firefox. */
	BookmarkTreeNodeType?: { SEPARATOR?: string };
}

export interface WebExtensionBookmarksApiProvider {
	bookmarks?: WebExtensionBookmarksApi;
}

export class BookmarkTreeAccessError extends Error {
	public readonly code: string;

	public constructor(code: string, message: string) {
		super(message);
		this.name = "BookmarkTreeAccessError";
		this.code = code;
	}
}

export function anchorNotFound(): SyncDomainError {
	return new SyncDomainError({
		code: SyncErrorCode.LocalAnchorNotFound,
		message: "The linked browser folder no longer exists.",
	});
}

export function requireBookmarks(
	browser: WebExtensionBookmarksApiProvider,
): WebExtensionBookmarksApi {
	const bookmarks = browser.bookmarks;
	if (!bookmarks?.getTree) {
		throw new BookmarkTreeAccessError(
			"bookmarks_api_unavailable",
			"browser.bookmarks API is unavailable",
		);
	}
	return bookmarks;
}
