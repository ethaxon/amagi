import { constrainBookmarkWrites } from "../bookmarks/write-policy/constraints";
import type { LocalSyncDependencies } from "./local-bookmark-sync";
import type { SyncBindingRef, SyncDirection } from "./preset";
import type {
	SyncMergePlanResponse,
	SyncPreviewCounts,
	SyncPreviewRequest,
	SyncResolvePlanRequest,
} from "./protocol";
import { withSyncSession } from "./session";
import { computeLocalNodesDigest } from "./snapshot";
import { savePendingPlan } from "./storage";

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
