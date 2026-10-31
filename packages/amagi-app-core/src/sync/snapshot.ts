import { bytesToHex } from "@noble/hashes/utils";
import type { CryptoService } from "../crypto";
import type { BookmarkSubtreeSnapshot } from "./bookmark-tree-access";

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
