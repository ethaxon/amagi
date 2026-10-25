import type { BookmarkMetadataPatch } from "../bookmarks/metadata";
import type {
	LocalNodeSnapshot,
	LocalNodeType,
	PeerTreeOutput,
} from "./protocol";

export interface BookmarkTransferNode {
	meta?: BookmarkMetadataPatch;
	nodeType: LocalNodeType;
	title: string;
	url: string | null;
	children: BookmarkTransferNode[];
}

/** The codec supplies the tree. Observation-local ids have no meaning across reads. */
export function snapshotPeerTree(options: {
	nodes: BookmarkTransferNode[];
	anchorId: string;
	observationId: string;
}) {
	const result: LocalNodeSnapshot[] = [];
	const createMetadata: Record<
		string,
		NonNullable<BookmarkTransferNode["meta"]>
	> = {};
	function visit(
		nodes: BookmarkTransferNode[],
		parentClientExternalId: string,
	) {
		nodes.forEach(({ children, meta, ...node }, index) => {
			const clientExternalId = `${options.observationId}/${result.length}`;
			if (meta) createMetadata[clientExternalId] = meta;
			result.push({ ...node, clientExternalId, parentClientExternalId, index });
			visit(children, clientExternalId);
		});
	}
	visit(options.nodes, options.anchorId);
	return { localNodes: result, createMetadata };
}

export function materializePeerTree(
	output: PeerTreeOutput,
): BookmarkTransferNode[] {
	const children = new Map<string, LocalNodeSnapshot[]>();
	for (const node of output.nodes) {
		const siblings = children.get(node.parentClientExternalId) ?? [];
		siblings.push(node);
		children.set(node.parentClientExternalId, siblings);
	}
	function visit(parentId: string): BookmarkTransferNode[] {
		return (children.get(parentId) ?? [])
			.sort((a, b) => a.index - b.index)
			.map((node) => ({
				nodeType: node.nodeType,
				title: node.title,
				url: node.url,
				children: visit(node.clientExternalId),
			}));
	}
	return visit(output.anchorId);
}

/** Destination readback verifies bookmark structure even when a codec also carries import metadata. */
export function sameOrderedBookmarks(
	expected: BookmarkTransferNode[],
	observed: BookmarkTransferNode[],
): boolean {
	return (
		expected.length === observed.length &&
		expected.every((node, index) => {
			const actual = observed[index];
			return (
				node.nodeType === actual.nodeType &&
				node.title === actual.title &&
				node.url === actual.url &&
				sameOrderedBookmarks(node.children, actual.children)
			);
		})
	);
}
