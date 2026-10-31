import { constrainBookmarkWrites } from "@ethaxon/amagi-app-core/bookmarks/write-policy";
import type { StorageArea } from "@ethaxon/amagi-app-core/storage";
import type { BookmarkTreeAccess } from "@ethaxon/amagi-app-core/sync";
import { supportsSeparators } from "./capabilities";
import { readBookmarkSubtree, readBookmarkTree } from "./tree-reader";
import { applyOperations } from "./tree-writer";
import { BookmarkUrlProjections } from "./url-projection";
import type { WebExtensionBookmarksApiProvider } from "./webextension-api";

export function createBookmarkTreeAccessForWebExtension(options: {
	browser: WebExtensionBookmarksApiProvider;
	storage: StorageArea;
}): BookmarkTreeAccess {
	const { browser, storage } = options;
	return {
		constrainSelection(selection) {
			return constrainBookmarkWrites({
				selection,
				skipSeparators: !supportsSeparators(browser),
			});
		},
		readTree({ bindings }) {
			return readBookmarkTree({ browser, storage, bindings });
		},
		async readSubtree(binding) {
			const urls = await BookmarkUrlProjections.load({ storage, binding });
			return readBookmarkSubtree({
				browser,
				localAnchorExternalId: binding.localAnchorExternalId,
				urls,
			});
		},
		async applyOperations({ binding, ...planOptions }) {
			const urls = await BookmarkUrlProjections.load({ storage, binding });
			return applyOperations({
				browser,
				urls,
				localAnchorExternalId: binding.localAnchorExternalId,
				...planOptions,
			});
		},
	};
}
