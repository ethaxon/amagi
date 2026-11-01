import { type } from "arktype";
import { isEqual } from "es-toolkit/predicate";
import { DocumentFormat } from "../bookmarks/codec";
import { previewBookmarkUrls } from "../bookmarks/representation";
import {
	type BookmarkWritePolicy,
	BookmarkWriteTarget,
	bookmarkImportBehavior,
	defaultWritePolicy,
	writeRepresentation,
} from "../bookmarks/write-policy";
import { previewBookmarkWriteRisks } from "../bookmarks/write-policy/risks";
import type { SyncDirection, SyncSelection } from "./preset";
import { syncSelectionSchema } from "./preset";
import { isPendingPreview } from "./preview";
import type { SyncMergePlanResponse } from "./protocol";

export function policyForFilePlan(
	plan?: Pick<SyncMergePlanResponse, "writePolicy"> | null,
) {
	return plan?.writePolicy ?? defaultWritePolicy(BookmarkWriteTarget.Generic);
}

/** A plan id identifies the server's immutable input observation. No file or handle is retained. */
export const filePreviewReferenceSchema = type({
	planId: "string",
	bindingId: "string",
	remoteClock: "number",
	selection: syncSelectionSchema,
	inputFormat: "string",
	outputFormat: type.enumerated(...Object.values(DocumentFormat)),
});
export type FilePreviewReference = typeof filePreviewReferenceSchema.infer;
export function matchesFilePreview(options: {
	plan?: Pick<
		SyncMergePlanResponse,
		"planId" | "bindingId" | "remoteClock" | "expiresAt" | "status"
	> | null;
	reference: FilePreviewReference | null;
	selection: SyncSelection;
	inputFormat: string;
	outputFormat: DocumentFormat;
}) {
	const { plan, reference } = options;
	return (
		!!plan &&
		!!reference &&
		plan.planId === reference.planId &&
		plan.bindingId === reference.bindingId &&
		reference.inputFormat === options.inputFormat &&
		reference.outputFormat === options.outputFormat &&
		isEqual(reference.selection, options.selection) &&
		isPendingPreview(plan, reference.remoteClock)
	);
}

export function filePlanSettings(options: {
	plan?: Pick<
		SyncMergePlanResponse,
		"direction" | "status" | "writePolicy"
	> | null;
	direction: SyncDirection;
	override: BookmarkWritePolicy | null;
	suggestedTarget: BookmarkWriteTarget;
	hasInput: boolean;
	peerId: string | null;
}) {
	const { plan, direction, override, suggestedTarget, hasInput, peerId } =
		options;
	const saved = policyForFilePlan(plan);
	const applied = plan?.status === "applied";
	const writing = (applied ? plan.direction : direction) !== "push";
	let policy = saved;
	if (!applied) {
		if (!writing) policy = defaultWritePolicy(BookmarkWriteTarget.Generic);
		else if (override) policy = override;
		else if (!plan?.writePolicy || plan.direction === "push")
			policy = defaultWritePolicy(suggestedTarget);
	}
	return {
		applied,
		writing,
		policy,
		canPreview: hasInput || (!peerId && direction === "pull"),
		canAssignToolbar:
			writing &&
			!applied &&
			hasInput &&
			policy.target !== BookmarkWriteTarget.Generic,
		writePolicyMatches:
			!hasInput &&
			plan?.direction === direction &&
			policy.target === saved.target &&
			isEqual(policy.preferences, saved.preferences),
	};
}

export function describeFilePreview(options: {
	plan?: SyncMergePlanResponse | null;
	format: DocumentFormat;
}) {
	const { plan, format } = options;
	if (!plan || (plan.status !== "draft" && plan.status !== "ready"))
		return null;
	const saved = policyForFilePlan(plan);
	const protectedFolders = saved.preferences.protectFolders
		? plan.items.flatMap((item) =>
				item.clientExternalId &&
				item.localState &&
				Object.hasOwn(saved.folderRoles, item.clientExternalId)
					? [item.localState.title]
					: [],
			)
		: [];
	const risks =
		plan.direction !== "push" && format === DocumentFormat.NetscapeHtml
			? previewBookmarkWriteRisks({
					plan,
					target: bookmarkImportBehavior(saved.target).representation,
				})
			: null;
	return {
		protectedFolders,
		risks,
		plan: previewBookmarkUrls({
			plan,
			target: writeRepresentation(saved),
			wholeTree: true,
		}),
	};
}
