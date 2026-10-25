import { bytesToHex } from "@noble/hashes/utils";
import type { CryptoService } from "../crypto";
import type { LocalNodeSnapshot } from "./protocol";

export async function computeLocalNodesDigest({
	nodes,
	crypto,
}: {
	nodes: readonly LocalNodeSnapshot[];
	crypto: Pick<CryptoService, "sha256">;
}): Promise<string> {
	const canonical = JSON.stringify(
		nodes.map((node) => [
			node.clientExternalId,
			node.parentClientExternalId,
			node.nodeType,
			node.title,
			node.url,
			node.index,
		]),
	);
	return `sha256:${bytesToHex(await crypto.sha256(new TextEncoder().encode(canonical)))}`;
}
