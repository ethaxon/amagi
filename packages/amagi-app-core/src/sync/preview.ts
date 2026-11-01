import { constrainBookmarkWrites } from "../bookmarks/write-policy/constraints";
import type { LocalSyncDependencies } from "./local-bookmark-sync";
import type { SyncBindingRef, SyncDirection } from "./preset";
import type {
	SyncMergePlanResponse,
	SyncPreviewCounts,
	SyncPreviewRequest,
	SyncResolvePlanRequest,
} from "./protocol";
import { MergePlanStatus } from "./protocol";
import { withSyncSession } from "./session";
import { computeLocalNodesDigest, matchesLocalObservation } from "./snapshot";
import { savePendingPlan } from "./storage";

export function isPendingPreview(
	plan: Pick<SyncMergePlanResponse, "status" | "expiresAt" | "remoteClock">,
	revisionClock: number,
) {
	return (
		(plan.status === MergePlanStatus.Draft ||
			plan.status === MergePlanStatus.Ready) &&
		plan.remoteClock === revisionClock &&
		Temporal.Instant.compare(plan.expiresAt, Temporal.Now.instant()) > 0
	);
}

export function buildSyncPreviewRequest({
	binding,
	peerId,
	...observation
}: {
	binding: Pick<
		SyncBindingRef,
		"id" | "localAnchorExternalId" | "remoteSubtreeRootId"
	>;
	peerId: string;
} & Omit<
	SyncPreviewRequest,
	| "expectedScope"
	| "bindingId"
	| "localAnchorExternalId"
	| "localSnapshotComplete"
>): SyncPreviewRequest {
	return {
		...observation,
		bindingId: binding.id,
		localAnchorExternalId: binding.localAnchorExternalId,
		expectedScope: { peerId, remoteSubtreeRootId: binding.remoteSubtreeRootId },
		localSnapshotComplete: true,
	};
}

export function buildSyncResolutionRequest(
	request: Partial<SyncResolvePlanRequest>,
): SyncResolvePlanRequest {
	return {
		itemResolutions: [],
		wrapperDecision: null,
		bulkAction: null,
		...request,
	};
}

type PreviewOptions = LocalSyncDependencies & {
	binding: SyncBindingRef;
	directionOverride?: SyncDirection | null;
	selection?: SyncPreviewRequest["selection"];
};

async function previewLocalSubtree<Result>(
	options: PreviewOptions,
	requestPreview: (request: SyncPreviewRequest) => Promise<{
		result: Result;
		pendingPlan: { planId: string; automatic: boolean } | null;
	}>,
) {
	return withSyncSession(options, async ({ session, peerId }) => {
		const localAnchorExternalId = options.binding.localAnchorExternalId;
		const observation = await options.bookmarkTree.readSubtree(options.binding);
		const selection = options.bookmarkTree.constrainSelection(
			options.selection,
		);
		const { result, pendingPlan } = await requestPreview(
			buildSyncPreviewRequest({
				binding: options.binding,
				peerId,
				profileId: options.binding.profileId ?? session.selectedProfile.id,
				directionOverride: options.directionOverride ?? null,
				selection: constrainBookmarkWrites({
					selection,
					constraints: observation.writeConstraints,
				}),
				localNodes: observation.nodes,
			}),
		);
		if (pendingPlan) {
			const localNodesDigest = await computeLocalNodesDigest({
				...observation,
				crypto: options.crypto,
			});
			await savePendingPlan(options.storage, options.binding.id, {
				...pendingPlan,
				localAnchorExternalId,
				localNodesDigest,
				serverApplied: false,
				createdMappings: [],
			});
		}
		return result;
	});
}

export function previewLocalSyncPlan(
	options: PreviewOptions,
): Promise<SyncMergePlanResponse> {
	return previewLocalSubtree(options, async (request) => {
		const result = await options.api.previewSyncPlan(request);
		return { result, pendingPlan: { planId: result.planId, automatic: false } };
	});
}

export function previewScheduledSync(
	options: PreviewOptions & { prepareIfReady: boolean },
): Promise<SyncPreviewCounts> {
	const { prepareIfReady } = options;
	return previewLocalSubtree(options, async (request) => {
		const result = await options.api.previewSummary({
			request,
			prepareIfReady,
		});
		return {
			result,
			pendingPlan:
				prepareIfReady && !result.openConflicts && result.planId
					? { planId: result.planId, automatic: true }
					: null,
		};
	});
}

/** Reopen only a still-current preview. An applied plan belongs to recovery. */
export async function reopenLocalSyncPlan(
	options: LocalSyncDependencies & { binding: SyncBindingRef; planId: string },
) {
	const { binding, planId, api } = options;
	return withSyncSession(
		{ ...options, forceRefreshSession: true },
		async ({ peerId, session, state }) => {
			const stored = state.pendingPlans[binding.id];
			if (
				!stored ||
				stored.serverApplied ||
				stored.planId !== planId ||
				stored.localAnchorExternalId !== binding.localAnchorExternalId
			)
				return null;
			const library = session.libraries.find((l) => l.id === binding.libraryId);
			if (!library || library.kind !== "normal") return null;
			const [{ bindings }, plan] = await Promise.all([
				api.listSyncBindings({ peerId, libraryId: library.id }),
				api.getSyncPlan({ planId }),
			]);
			const linked = bindings.find((link) => link.id === binding.id);
			if (
				!linked?.enabled ||
				linked.peerId !== peerId ||
				linked.libraryId !== binding.libraryId ||
				linked.localAnchorExternalId !== binding.localAnchorExternalId ||
				linked.remoteSubtreeRootId !== binding.remoteSubtreeRootId ||
				linked.profileId !== binding.profileId ||
				plan.planId !== planId ||
				plan.libraryId !== library.id ||
				plan.bindingId !== binding.id ||
				!isPendingPreview(plan, library.currentRevisionClock)
			)
				return null;
			return (await matchesLocalObservation({ ...options, stored }))
				? plan
				: null;
		},
	);
}
