import {
	type ApplyBookmarkOperationsOptions,
	type ApplyBookmarkOperationsResult,
	LocalApplyError,
	type LocalApplyOp,
	LocalApplyOpKind,
	LocalNodeType,
	orderLocalOperations,
	SyncDomainError,
	SyncErrorCode,
} from "@ethaxon/amagi-app-core/sync";
import { supportsSeparators } from "./capabilities";
import { nativeWriteConstraints } from "./node-metadata";
import { BookmarkTreeIndex } from "./tree-index";
import type { BookmarkUrlProjections } from "./url-projection";
import {
	anchorNotFound,
	requireBookmarks,
	type WebExtensionBookmarksApiProvider,
} from "./webextension-api";

/**
 * Carries out the local half of a merge plan. The whole plan is checked against
 * the browser's current tree first, so a plan that no longer fits writes nothing.
 */
export async function applyOperations(
	options: Omit<ApplyBookmarkOperationsOptions, "binding"> & {
		localAnchorExternalId: string;
		browser: WebExtensionBookmarksApiProvider;
		urls?: BookmarkUrlProjections;
	},
): Promise<ApplyBookmarkOperationsResult> {
	const bookmarks = requireBookmarks(options.browser);
	const [root] = await bookmarks.getTree();
	const tree = new BookmarkTreeIndex(root);
	const constraints = root && nativeWriteConstraints(root);
	const fixed = new Set(constraints?.fixedNodeIds);
	if (root) fixed.add(root.id);
	const locked = new Set(constraints?.lockedParentIds);
	if (!tree.isFolder(options.localAnchorExternalId)) {
		throw anchorNotFound();
	}
	const completed = (options.completedMappings ?? []).filter((mapping) =>
		tree.has(mapping.clientExternalId),
	);
	const completedServerIds = new Set(
		completed.map((mapping) => mapping.serverNodeId),
	);
	const clientIds = new Map(
		[...(options.knownMappings ?? []), ...completed].map((mapping) => [
			mapping.serverNodeId,
			mapping.clientExternalId,
		]),
	);
	for (const op of options.ops) {
		if (op.kind !== LocalApplyOpKind.Create && op.clientExternalId) {
			clientIds.set(op.serverNodeId, op.clientExternalId);
		}
	}
	const ops = orderLocalOperations(options.ops).filter(
		(op) =>
			op.kind !== LocalApplyOpKind.Create ||
			!completedServerIds.has(op.serverNodeId),
	);
	const createdIds = new Map(
		completed.map((mapping) => [
			mapping.serverNodeId,
			mapping.clientExternalId,
		]),
	);
	const resolveParentId = (op: LocalApplyOp): string | undefined =>
		(op.parentServerNodeId
			? createdIds.get(op.parentServerNodeId)
			: undefined) ??
		op.parentClientExternalId ??
		(op.parentServerNodeId
			? clientIds.get(op.parentServerNodeId)
			: options.localAnchorExternalId);

	const foldersToCreate = new Set(
		ops
			.filter(
				(op) =>
					op.kind === LocalApplyOpKind.Create &&
					op.nodeType === LocalNodeType.Folder,
			)
			.map((op) => op.serverNodeId),
	);
	for (const op of ops) {
		if (
			op.kind === LocalApplyOpKind.Create &&
			op.nodeType === LocalNodeType.Separator &&
			!supportsSeparators(options.browser)
		) {
			throw invalidPlan(op, "this browser cannot create a separator");
		}
		const isPlaced =
			op.kind === LocalApplyOpKind.Create || op.kind === LocalApplyOpKind.Move;
		const parentId = resolveParentId(op);
		const existingId = clientIds.get(op.serverNodeId);
		if (
			(op.kind !== LocalApplyOpKind.Create &&
				existingId &&
				fixed.has(existingId)) ||
			(isPlaced && parentId && locked.has(parentId))
		)
			throw invalidPlan(op, "the peer protects this node or its destination");
		if (
			isPlaced &&
			!(op.parentServerNodeId && foldersToCreate.has(op.parentServerNodeId)) &&
			!(parentId && tree.isFolder(parentId))
		) {
			throw invalidPlan(op, "its folder is not in this browser");
		}
		if (
			(op.kind === LocalApplyOpKind.Update ||
				op.kind === LocalApplyOpKind.Move) &&
			!tree.has(clientIds.get(op.serverNodeId))
		) {
			throw invalidPlan(op, "its bookmark is not in this browser");
		}
	}

	const localCreatedMappings = [...completed];
	async function writeOperations() {
		for (const op of ops) {
			const id = clientIds.get(op.serverNodeId) ?? "";
			const parentId = resolveParentId(op) ?? options.localAnchorExternalId;
			switch (op.kind) {
				case LocalApplyOpKind.Create: {
					const created = await bookmarks.create({
						parentId,
						index: tree.clampIndex({ parentId, index: op.targetIndex }),
						title: op.title,
						...(op.nodeType === LocalNodeType.Bookmark && op.url
							? { url: op.url }
							: {}),
						...(op.nodeType === LocalNodeType.Separator
							? { type: "separator" as const }
							: {}),
					});
					createdIds.set(op.serverNodeId, created.id);
					localCreatedMappings.push({
						serverNodeId: op.serverNodeId,
						clientExternalId: created.id,
					});
					options.urls?.record(created, op.url);
					tree.place({
						id: created.id,
						parentId,
						index: op.targetIndex,
						isFolder: op.nodeType === LocalNodeType.Folder,
					});
					break;
				}
				case LocalApplyOpKind.Update: {
					const updated = await bookmarks.update(id, {
						title: op.title,
						...(op.nodeType === LocalNodeType.Bookmark && op.url
							? { url: op.url }
							: {}),
					});
					options.urls?.record(updated, op.url);
					break;
				}
				case LocalApplyOpKind.Move: {
					const index = tree.clampIndex({
						parentId,
						index: op.targetIndex,
						movingId: id,
					});
					const forward = tree.isBefore({ id, parentId, index });
					const moved = await bookmarks.move(id, { parentId, index });
					// Chrome counts the moving node itself when it moves down its own folder.
					if (forward && moved.index === index - 1) {
						await bookmarks.move(id, { parentId, index: index + 1 });
					}
					tree.place({ id, parentId, index: op.targetIndex });
					break;
				}
				case LocalApplyOpKind.Delete:
					// Gone already with its folder, or in an interrupted run.
					if (tree.has(id)) {
						await (tree.isFolder(id) && bookmarks.removeTree
							? bookmarks.removeTree(id)
							: (bookmarks.remove ?? bookmarks.removeTree)?.call(
									bookmarks,
									id,
								));
						tree.remove(id);
					}
					break;
			}
		}
	}
	try {
		// Persist the successful prefix on interruption, once per batch of native writes.
		await writeOperations().finally(() => options.urls?.flush());
	} catch (error) {
		throw new LocalApplyError({
			message: error instanceof Error ? error.message : String(error),
			localCreatedMappings,
		});
	}
	return { localCreatedMappings };
}

function invalidPlan(op: LocalApplyOp, reason: string): SyncDomainError {
	return new SyncDomainError({
		code: SyncErrorCode.InvalidLocalPlan,
		message: `Nothing was changed in this browser: “${op.title}” cannot be applied because ${reason}.`,
	});
}
