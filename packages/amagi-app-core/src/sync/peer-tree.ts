import type { BookmarkMetadataPatch } from "../bookmarks/metadata";
import type { BookmarkFolderRole } from "../bookmarks/write-policy";
import type {
	LocalNodeSnapshot,
	LocalNodeType,
	PeerTreeOutput,
} from "./protocol";

export interface BookmarkTransferNode {
	meta?: BookmarkMetadataPatch;
	folderRole?: BookmarkFolderRole;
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
	const folderRoles: Record<string, BookmarkFolderRole> = {};
	const createMetadata: Record<
		string,
		NonNullable<BookmarkTransferNode["meta"]>
	> = {};
	function visit(
		nodes: BookmarkTransferNode[],
		parentClientExternalId: string,
	) {
		nodes.forEach(({ children, meta, folderRole, ...node }, index) => {
			const clientExternalId = `${options.observationId}/${result.length}`;
			if (folderRole && node.nodeType === "folder")
				folderRoles[clientExternalId] = folderRole;
			if (meta) createMetadata[clientExternalId] = meta;
			result.push({ ...node, clientExternalId, parentClientExternalId, index });
			visit(children, clientExternalId);
		});
	}
	visit(options.nodes, options.anchorId);
	return { localNodes: result, createMetadata, folderRoles };
}

export function materializePeerTree(
	output: PeerTreeOutput,
	folderRoles: Record<string, BookmarkFolderRole> = {},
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
				...(node.nodeType === "folder" &&
				Object.hasOwn(folderRoles, node.clientExternalId)
					? { folderRole: folderRoles[node.clientExternalId] }
					: {}),
				title: node.title,
				url: node.url,
				children: visit(node.clientExternalId),
			}));
	}
	return visit(output.anchorId);
}
