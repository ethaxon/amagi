import { type } from "arktype";
import { isEqual } from "es-toolkit/predicate";
import type {
	LocalBookmarkSyncClient,
	LocalMergePlan,
} from "./local-bookmark-sync";
import {
	parseSyncSelection,
	syncBindingRefSchema,
	syncDirectionSchema,
	syncSelectionSchema,
} from "./preset";
import { isPendingPreview } from "./preview";

export const localPreviewReferenceSchema = type({
	binding: syncBindingRefSchema,
	selection: syncSelectionSchema,
	planId: "string",
	direction: syncDirectionSchema,
	remoteClock: "number",
});
export type LocalPreviewReference = typeof localPreviewReferenceSchema.infer;
export interface LocalPreview {
	binding: LocalPreviewReference["binding"];
	selection: LocalPreviewReference["selection"];
	plan: LocalMergePlan;
}
export function referenceForPreview({
	binding,
	selection,
	plan,
}: LocalPreview): LocalPreviewReference {
	return {
		binding,
		selection,
		planId: plan.planId,
		direction: plan.direction,
		remoteClock: plan.remoteClock,
	};
}

export async function restoreLocalPreview(options: {
	client: LocalBookmarkSyncClient;
	reference: LocalPreviewReference;
	inputs: {
		paths: string;
		titles: string;
		replace: boolean;
		anchorId: string | null;
	};
}): Promise<LocalPreview | null> {
	const { client, reference, inputs } = options;
	const { binding, selection, planId, direction, remoteClock } = reference;
	if (
		inputs.anchorId !== null &&
		inputs.anchorId !== binding.localAnchorExternalId
	)
		return null;
	if (
		!isEqual(parseSyncSelection({ ...inputs, direction }), {
			excludePaths: selection.excludePaths,
			excludeTitles: selection.excludeTitles,
			replaceDestination: selection.replaceDestination,
		})
	)
		return null;
	const plan = await client.reopenPreview?.({ planId, binding });
	return plan &&
		plan.planId === planId &&
		plan.bindingId === binding.id &&
		plan.libraryId === binding.libraryId &&
		plan.direction === direction &&
		isPendingPreview(plan, remoteClock)
		? { binding, selection, plan }
		: null;
}
