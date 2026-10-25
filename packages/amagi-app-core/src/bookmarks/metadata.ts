export const ReadingState = {
	Unread: "unread",
	Reading: "reading",
	Archived: "archived",
} as const;

export type ReadingState = (typeof ReadingState)[keyof typeof ReadingState];

export interface BookmarkMetadata {
	description: string | null;
	tags: string[];
	starred: boolean;
	readingState: ReadingState | null;
	/** What the page itself says; set only by `enrichNode`. */
	pageTitle?: string | null;
	canonicalUrl?: string | null;
	/** Read natively via `ResourceGrantService` signed URLs, never from the page's own server. */
	faviconAssetId?: string | null;
}

/** Omitted fields stay as they are; an empty string clears a text field. */
export interface BookmarkMetadataPatch {
	description?: string;
	tags?: string[];
	starred?: boolean;
	readingState?: ReadingState | "";
}
