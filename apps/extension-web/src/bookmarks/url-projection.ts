import {
	previewBookmarkUrls as previewForTarget,
	projectedBookmarkUrl,
	representationForBrowser,
} from "@ethaxon/amagi-app-core/bookmarks/representation";
import type { StorageArea } from "@ethaxon/amagi-app-core/storage";
import type {
	BookmarkTreeScope,
	SyncMergePlanResponse,
} from "@ethaxon/amagi-app-core/sync";
import { type } from "arktype";
import type { WebExtensionBookmarkNode } from "./webextension-api";

function nativeRepresentation() {
	return representationForBrowser(import.meta.env.BROWSER);
}

export function previewBookmarkUrls(plan: SyncMergePlanResponse) {
	return previewForTarget({ plan, target: nativeRepresentation() });
}

const projection = type({
	id: "string",
	"dateAdded?": "number",
	originalUrl: "string",
	nativeUrl: "string",
});
const storedProjections = type({
	remoteSubtreeRootId: "string",
	entries: projection.array(),
});
function storageKey(bindingId: string) {
	return `amagi.bookmarks.urlProjections.${bindingId}`;
}

/** Only a successful native write can establish the meaning of a browser-specific URL. */
export class BookmarkUrlProjections {
	private dirty = false;
	private readonly observed = new Set<string>();
	private readonly entries = new Map<string, typeof projection.infer>();
	private constructor(
		private readonly storage: StorageArea,
		private readonly key: string,
		private readonly remoteSubtreeRootId: string,
	) {}

	static async load({
		storage,
		binding,
	}: {
		storage: StorageArea;
		binding: BookmarkTreeScope;
	}) {
		// Rebinding a folder can keep the binding ID while replacing its remote subtree.
		const result = new BookmarkUrlProjections(
			storage,
			storageKey(binding.id),
			binding.remoteSubtreeRootId,
		);
		const stored = await storage.getJson<unknown>(result.key);
		if (
			storedProjections.allows(stored) &&
			stored.remoteSubtreeRootId === binding.remoteSubtreeRootId
		) {
			for (const entry of stored.entries) {
				if (
					projectedBookmarkUrl({
						url: entry.originalUrl,
						target: nativeRepresentation(),
					}) === entry.nativeUrl
				)
					result.entries.set(entry.id, entry);
			}
		}
		return result;
	}

	static forget(storage: StorageArea, bindingId: string) {
		return storage.remove(storageKey(bindingId));
	}

	record(node: WebExtensionBookmarkNode, originalUrl: string | null) {
		if (
			originalUrl &&
			node.url &&
			node.url ===
				projectedBookmarkUrl({
					url: originalUrl,
					target: nativeRepresentation(),
				})
		) {
			this.entries.set(node.id, {
				id: node.id,
				...(node.dateAdded === undefined ? {} : { dateAdded: node.dateAdded }),
				originalUrl,
				nativeUrl: node.url,
			});
		} else if (!this.entries.delete(node.id)) return;
		this.dirty = true;
	}

	originalUrl(node: WebExtensionBookmarkNode) {
		const entry = this.entries.get(node.id);
		if (
			entry &&
			entry.nativeUrl === node.url &&
			entry.dateAdded === node.dateAdded
		) {
			this.observed.add(node.id);
			return entry.originalUrl;
		}
		return undefined;
	}

	/** Once a change is observed, putting the native URL back is a new user edit. */
	async prune() {
		const before = this.entries.size;
		for (const id of this.entries.keys()) {
			if (!this.observed.has(id)) this.entries.delete(id);
		}
		if (this.entries.size !== before) this.dirty = true;
		await this.flush();
	}

	async flush() {
		if (!this.dirty) return;
		if (this.entries.size)
			await this.storage.setJson(this.key, {
				remoteSubtreeRootId: this.remoteSubtreeRootId,
				entries: [...this.entries.values()],
			});
		else await this.storage.remove(this.key);
		this.dirty = false;
	}
}
