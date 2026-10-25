import type { Translate } from "../../i18n";
import { browserName } from "../../spoke/environment";
import type { SyncPeerDetailView } from "../../sync-peer";

export function describeBookmarkAccess(
	capabilities: Record<string, unknown>,
	t: Translate,
): string {
	const read = capabilities.canReadBookmarks;
	const write = capabilities.canWriteBookmarks;
	if (read === undefined && write === undefined) {
		return t("spokes.bookmarkAccessNotReported");
	}
	if (read && write) {
		return t("spokes.readsAndWritesBookmarks");
	}
	if (read) {
		return t("spokes.readsBookmarksOnly");
	}
	return write ? t("spokes.writesBookmarksOnly") : t("spokes.noBookmarkAccess");
}

export function peerLabels(peers: readonly SyncPeerDetailView[]) {
	const seen = new Set<string>();
	const duplicates = new Set<string>();
	for (const { displayName } of peers) {
		if (seen.has(displayName)) duplicates.add(displayName);
		seen.add(displayName);
	}
	return new Map(
		peers.map(({ id, displayName }) => [
			id,
			duplicates.has(displayName)
				? `${displayName} · ${id.slice(-8)}`
				: displayName,
		]),
	);
}

export function formatPeerLabel(name: string | null, family: string | null) {
	const browser = family && family !== "unknown" ? browserName(family) : null;
	return [name, browser !== name ? browser : null].filter(Boolean).join(" · ");
}
