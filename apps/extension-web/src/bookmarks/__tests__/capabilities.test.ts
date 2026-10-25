import { describe, expect, it } from "vitest";
import { bookmarkCapabilities } from "../capabilities";
import { FakeBookmarks } from "./fake-bookmarks.fixture";

describe("bookmark capabilities", () => {
	it("reports unavailable APIs without an installed bookmarks permission", () => {
		expect(bookmarkCapabilities({})).toMatchObject({
			canReadBookmarks: false,
			canWriteBookmarks: false,
			canCreateSeparators: false,
		});
	});
	it("allows a browser with removeTree alone to write and reports native separator support", () => {
		const bookmarks = new FakeBookmarks([]);
		const api = {
			getTree: bookmarks.getTree,
			create: bookmarks.create,
			update: bookmarks.update,
			move: bookmarks.move,
			removeTree: async () => {},
			BookmarkTreeNodeType: { SEPARATOR: "separator" },
		};
		expect(bookmarkCapabilities({ bookmarks: api })).toMatchObject({
			canWriteBookmarks: true,
			canCreateSeparators: true,
		});
		const { removeTree, ...readOnly } = api;
		expect(
			bookmarkCapabilities({ bookmarks: readOnly }).canWriteBookmarks,
		).toBe(false);
	});
});
