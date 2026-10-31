import { isEqual } from "es-toolkit/predicate";
import type { CryptoService } from "../crypto";
import type { BookmarkTreeAccess } from "./bookmark-tree-access";
import { LocalApplyError, SyncDomainError, SyncErrorCode } from "./errors";
import type { SyncBindingRef } from "./preset";
import type { AmagiSyncApi } from "./protocol";
import { computeLocalNodesDigest } from "./snapshot";
import {
	LocalSyncStatus,
	type PendingPlanState,
	type SyncStorage,
	withoutPendingPlan,
} from "./storage";

export interface ApplyAndAckSyncPlanResult {
	planId: string;
	bindingId: string;
	baseClock: number;
	/** Differs from the binding's previous folder after `reanchor_to_inner_root`. */
	localAnchorExternalId: string;
	localChanges: number;
}

/**
 * Commits the plan in the cloud, carries its local half out, and acknowledges
 * the outcome. The cloud replays an applied plan, so calling this again after a
 * local failure finishes the plan instead of repeating it.
 */
export async function applyAndAckSyncPlan(options: {
	crypto: Pick<CryptoService, "sha256">;
	api: Pick<AmagiSyncApi, "applySyncPlan" | "ackSyncPlan">;
	bookmarkTree: Pick<BookmarkTreeAccess, "readSubtree" | "applyOperations">;
	storage: SyncStorage;
	planId: string;
	binding: SyncBindingRef;
	now?: () => Temporal.Instant;
}): Promise<ApplyAndAckSyncPlanResult> {
	const { bookmarkTree, api, binding, planId, storage } = options;
	let state = await storage.loadState();
	const stored = state.pendingPlans[binding.id];
	if (!stored || stored.planId !== planId) {
		// Without what the plan was computed against, its local half is not safe to run.
		throw new SyncDomainError({
			code: SyncErrorCode.LocalTreeChanged,
			message:
				"The local preview for this plan is no longer available. Preview again.",
		});
	}
	if (!stored.serverApplied) {
		const currentNodes = await bookmarkTree.readSubtree({
			...binding,
			localAnchorExternalId: stored.localAnchorExternalId,
		});
		const matches =
			(await computeLocalNodesDigest({
				...currentNodes,
				crypto: options.crypto,
			})) === stored.localNodesDigest;
		if (!matches) {
			throw new SyncDomainError({
				code: SyncErrorCode.LocalTreeChanged,
				message: "Local bookmarks changed after the preview. Preview again.",
			});
		}
	}

	const applied = await api.applySyncPlan({
		planId,
		request: { confirm: true },
	});
	const localAnchorExternalId =
		applied.updatedLocalAnchorExternalId ?? stored.localAnchorExternalId;
	const pending: PendingPlanState = { ...stored, serverApplied: true };
	state = {
		...state,
		pendingPlans: { ...state.pendingPlans, [binding.id]: pending },
	};
	await storage.saveState(state);

	async function recordCreatedMappings(
		createdMappings: PendingPlanState["createdMappings"],
	) {
		if (isEqual(createdMappings, pending.createdMappings)) return;
		state = {
			...state,
			pendingPlans: {
				...state.pendingPlans,
				[binding.id]: { ...pending, createdMappings },
			},
		};
		await storage.saveState(state);
	}

	const targetBinding = { ...binding, localAnchorExternalId };
	let createdMappings: PendingPlanState["createdMappings"];
	try {
		const local = await bookmarkTree.applyOperations({
			binding: targetBinding,
			ops: applied.localApplyOps,
			knownMappings: [
				{
					serverNodeId: binding.remoteSubtreeRootId,
					clientExternalId: localAnchorExternalId,
				},
				...applied.serverCreatedMappings,
				...applied.reconciledMappings,
			],
			completedMappings: pending.createdMappings,
		});
		createdMappings = local.localCreatedMappings;
	} catch (error) {
		if (error instanceof LocalApplyError)
			await recordCreatedMappings(error.localCreatedMappings);
		throw error;
	}
	await recordCreatedMappings(createdMappings);

	const { nodes: finalLocalNodes } =
		await bookmarkTree.readSubtree(targetBinding);
	const ack = await api.ackSyncPlan({
		planId,
		request: {
			appliedClock: applied.newClock,
			localCreatedMappings: createdMappings,
			finalLocalNodes,
		},
	});

	state = {
		...state,
		pendingPlans: withoutPendingPlan(state.pendingPlans, binding.id),
		lastSyncStatus: {
			state: LocalSyncStatus.Synced,
			libraryId: binding.libraryId,
			updatedAt: (options.now?.() ?? Temporal.Now.instant()).toString({
				fractionalSecondDigits: 3,
			}),
			message: "sync completed successfully",
		},
	};
	await storage.saveState(state);
	return {
		planId,
		bindingId: binding.id,
		baseClock: ack.baseClock,
		localAnchorExternalId,
		localChanges: applied.localApplyOps.length,
	};
}
