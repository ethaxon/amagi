export const BookmarkAnchorKind = {
	Toolbar: "toolbar",
	Other: "other",
	Mobile: "mobile",
	Root: "root",
	Folder: "folder",
} as const;

export type BookmarkAnchorKind =
	(typeof BookmarkAnchorKind)[keyof typeof BookmarkAnchorKind];

export interface BookmarkAnchor {
	id: string;
	parentId: string | null;
	/** Native title, including the empty string. Display fallbacks belong to the view. */
	title: string;
	rootKind: BookmarkAnchorKind;
	preferred?: boolean;
	supportsSeparators?: boolean;
	canReadChildren: boolean;
	canWriteChildren: boolean;
	canWriteDescendants: boolean;
}
