import type { LocalBookmarkAdapter, LocalBookmarkSnapshot } from "./adapter";
import { SyncClientError, SyncDomainError, SyncErrorCode } from "./errors";
import {
	type AmagiSyncApi,
	LocalNodeType,
	type MappingRebuildNode,
	type RebuildMappingsSummaryView,
} from "./protocol";
import { type OpenSyncSessionOptions, openSyncSession } from "./session";
import { LocalSyncStatus } from "./storage";

function mappingNodes({
	rootId,
	nodes,
}: LocalBookmarkSnapshot): MappingRebuildNode[] {
	// Snapshots are parent-first. Only folders can supply a path to a child.
	const paths = new Map([[rootId, ""]]);
	const seen = new Set([rootId]);
	return nodes.map((node) => {
		const id = node.clientExternalId;
		if (!id.trim() || seen.has(id))
			throw new SyncClientError("Bookmark IDs must be non-empty and unique.");
		seen.add(id);
		const parentPath = paths.get(node.parentClientExternalId);
		if (parentPath === undefined)
			throw new SyncClientError("A bookmark must follow its parent folder.");
		const title = node.title.trim();
		let folderPath = parentPath;
		if (node.nodeType === LocalNodeType.Folder) {
			folderPath = [parentPath, title].filter(Boolean).join("/");
			paths.set(id, folderPath);
		}
		return {
			clientExternalId: id,
			parentClientExternalId:
				node.parentClientExternalId === rootId
					? null
					: node.parentClientExternalId,
			nodeType: node.nodeType,
			title,
			url: node.url?.trim() || null,
			folderPath: folderPath || null,
		};
	});
}
export interface RebuildPeerMappingsOptions extends OpenSyncSessionOptions {
	adapter: Pick<LocalBookmarkAdapter, "loadBookmarkTree">;
	api: Pick<
		AmagiSyncApi,
		"registerPeer" | "startSession" | "listSyncBindings" | "rebuildMappings"
	>;
	dryRun?: boolean;
	now?: () => Temporal.Instant;
}

export interface RebuildMappingsResult {
	dryRun: boolean;
	libraryId: string;
	libraryName: string;
	currentClock: number;
	summary: RebuildMappingsSummaryView;
}

/**
 * Matches the local tree to the library again. Never touches either tree;
 * a dry run leaves the pending plans alone too.
 */
export async function rebuildPeerMappings(
	options: RebuildPeerMappingsOptions,
): Promise<RebuildMappingsResult> {
	const now = options.now ?? (() => Temporal.Now.instant());
	const dryRun = options.dryRun ?? false;
	const { state, peerId, session } = await openSyncSession({
		...options,
		forceRefreshSession: true,
	});
	const selectedLibrary = session.libraries.find(
		(library) => library.projection === "include",
	);
	if (!selectedLibrary) {
		throw new SyncDomainError({
			code: SyncErrorCode.NoIncludedLibrary,
			message:
				"Create a normal library included by the profile before rebuilding mappings.",
		});
	}
	const { bindings } = await options.api.listSyncBindings({
		peerId,
		libraryId: selectedLibrary.id,
	});
	const response = await options.api.rebuildMappings({
		peerId,
		libraryId: selectedLibrary.id,
		profileId: session.selectedProfile.id,
		dryRun,
		localNodes: mappingNodes(
			await options.adapter.loadBookmarkTree({ bindings }),
		),
	});

	if (!dryRun) {
		await options.storage.saveState({
			...state,
			// What is already in the cloud must still be finished here; every other
			// plan was prepared against the old mappings.
			pendingPlans: Object.fromEntries(
				Object.entries(state.pendingPlans).filter(
					([, pending]) => pending.serverApplied,
				),
			),
			lastSyncStatus: {
				state: LocalSyncStatus.Idle,
				libraryId: selectedLibrary.id,
				updatedAt: now().toString({ fractionalSecondDigits: 3 }),
				message: "Mappings were rebuilt. Preview to see what is left to sync.",
			},
		});
	}

	return {
		dryRun,
		libraryId: selectedLibrary.id,
		libraryName: selectedLibrary.name,
		currentClock: response.currentClock,
		summary: response.summary,
	};
}
