import { bytesToHex } from "@noble/hashes/utils";
import type { CryptoService } from "../crypto";
import type {
	BookmarkSubtreeSnapshot,
	BookmarkTreeAccess,
} from "./bookmark-tree-access";
import type { SyncBindingRef } from "./preset";
import type { PendingPlanState } from "./storage";

export async function computeLocalNodesDigest({
	nodes,
	writeConstraints,
	crypto,
}: BookmarkSubtreeSnapshot & {
	crypto: Pick<CryptoService, "sha256">;
}): Promise<string> {
	const canonical = JSON.stringify([
		writeConstraints,
		nodes.map((node) => [
			node.clientExternalId,
			node.parentClientExternalId,
			node.nodeType,
			node.title,
			node.url,
			node.index,
		]),
	]);
	return `sha256:${bytesToHex(await crypto.sha256(new TextEncoder().encode(canonical)))}`;
}

export async function matchesLocalObservation(options: {
	binding: SyncBindingRef;
	stored: PendingPlanState;
	bookmarkTree: Pick<BookmarkTreeAccess, "readSubtree">;
	crypto: Pick<CryptoService, "sha256">;
}) {
	const current = await options.bookmarkTree.readSubtree({
		...options.binding,
		localAnchorExternalId: options.stored.localAnchorExternalId,
	});
	return (
		(await computeLocalNodesDigest({ ...current, crypto: options.crypto })) ===
		options.stored.localNodesDigest
	);
}
