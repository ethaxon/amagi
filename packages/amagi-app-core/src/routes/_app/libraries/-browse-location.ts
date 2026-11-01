import { type } from "arktype";

/** What is open or filtered in a folder; the folder itself is in the path. */
export const browseSearchSchema = type({
	"nodeId?": "string | undefined",
	"deleted?": "boolean | undefined",
	"starred?": "boolean | undefined",
}).onUndeclaredKey("delete");

/** Where in a library someone is; pages keep it in their address. */
export type LibraryBrowseLocation = typeof browseSearchSchema.infer & {
	folderId?: string | undefined;
};
