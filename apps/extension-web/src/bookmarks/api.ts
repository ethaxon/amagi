export interface BrowserBookmarkNode {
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
	children?: BrowserBookmarkNode[];
}

export interface BookmarksApi {
	getTree(): Promise<BrowserBookmarkNode[]>;
	getSubTree?(id: string): Promise<BrowserBookmarkNode[]>;
	create(details: {
		parentId?: string;
		index?: number;
		title?: string;
		url?: string;
		/** Firefox only. */
		type?: "separator";
	}): Promise<BrowserBookmarkNode>;
	update(
		id: string,
		changes: { title?: string; url?: string },
	): Promise<BrowserBookmarkNode>;
	move(
		id: string,
		destination: { parentId?: string; index?: number },
	): Promise<BrowserBookmarkNode>;
	remove?(id: string): Promise<void>;
	removeTree?(id: string): Promise<void>;
	/** Present where the browser has separators, which is Firefox. */
	BookmarkTreeNodeType?: { SEPARATOR?: string };
}

export interface BookmarkAccess {
	bookmarks?: BookmarksApi;
}
