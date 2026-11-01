import type {
	LocalBookmarkSyncClient,
	LocalSyncStatusView,
	RebuildMappingsResult,
	ScheduledSyncState,
} from "@ethaxon/amagi-app-core/sync";
import {
	syncBindingRefSchema,
	syncDirectionSchema,
	syncScheduleInputSchema,
	syncSelectionSchema,
} from "@ethaxon/amagi-app-core/sync";

export const SyncMessageType = {
	RebuildMappings: "amagi.sync.rebuild",
	GetLocalSyncStatus: "amagi.sync.status",
	GetScheduledSyncState: "amagi.scan.status",
	RunScanNow: "amagi.scan.run",
	UpdateSyncSchedule: "amagi.scan.schedule",
	BindLocalPeer: "amagi.sync.peer.local",
	ListBindings: "amagi.sync.bindings.list",
	UpsertBinding: "amagi.sync.bindings.upsert",
	DeleteBinding: "amagi.sync.bindings.delete",
	PreviewPlan: "amagi.sync.preview",
	ReopenPreview: "amagi.sync.preview.reopen",
	ResolvePlan: "amagi.sync.resolve",
	ApplyPlan: "amagi.sync.apply",
} as const;

export type SyncMessageType =
	(typeof SyncMessageType)[keyof typeof SyncMessageType];

export type ScheduledSyncMessage =
	| { type: typeof SyncMessageType.GetScheduledSyncState }
	| { type: typeof SyncMessageType.RunScanNow }
	| ({
			type: typeof SyncMessageType.UpdateSyncSchedule;
	  } & import("@ethaxon/amagi-app-core/sync").SyncSchedule);

/** Messages carry the app's own call, and answer with what it resolves to. */
interface LocalSyncCalls {
	[SyncMessageType.BindLocalPeer]: (options: {
		existingPeerId: string;
	}) => Promise<string>;
	[SyncMessageType.ListBindings]: LocalBookmarkSyncClient["listBindings"];
	[SyncMessageType.UpsertBinding]: LocalBookmarkSyncClient["upsertBinding"];
	[SyncMessageType.DeleteBinding]: LocalBookmarkSyncClient["deleteBinding"];
	[SyncMessageType.ReopenPreview]: NonNullable<
		LocalBookmarkSyncClient["reopenPreview"]
	>;
	[SyncMessageType.PreviewPlan]: LocalBookmarkSyncClient["preview"];
	[SyncMessageType.ResolvePlan]: LocalBookmarkSyncClient["resolve"];
	[SyncMessageType.ApplyPlan]: LocalBookmarkSyncClient["applyAndAck"];
}

export type LocalSyncMessageType = keyof LocalSyncCalls;

export type LocalSyncMessage = {
	[Type in LocalSyncMessageType]: {
		type: Type;
		options: NonNullable<Parameters<LocalSyncCalls[Type]>[0]>;
	};
}[LocalSyncMessageType];

export type LocalSyncResult<Type extends LocalSyncMessageType> = Awaited<
	ReturnType<LocalSyncCalls[Type]>
>;

export interface LocalSyncMessageResponse<
	Type extends LocalSyncMessageType = LocalSyncMessageType,
> {
	ok: true;
	result: LocalSyncResult<Type>;
}

export type SyncRequest =
	| ScheduledSyncMessage
	| LocalSyncMessage
	| { type: typeof SyncMessageType.RebuildMappings; dryRun: boolean }
	| { type: typeof SyncMessageType.GetLocalSyncStatus };

export type SyncMessageResponse =
	| LocalSyncStatusView
	| RebuildMappingsResult
	| ScheduledSyncState
	| LocalSyncMessageResponse;

export function isScheduledSyncMessage(
	value: unknown,
): value is ScheduledSyncMessage {
	return (
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		(value.type === SyncMessageType.GetScheduledSyncState ||
			value.type === SyncMessageType.RunScanNow ||
			(value.type === SyncMessageType.UpdateSyncSchedule &&
				syncScheduleInputSchema.allows(value)))
	);
}

export function isSyncRequest(value: unknown): value is SyncRequest {
	return (
		isScheduledSyncMessage(value) ||
		isLocalSyncMessage(value) ||
		isLocalSyncMaintenanceMessage(value)
	);
}

export function isLocalSyncMessage(value: unknown): value is LocalSyncMessage {
	if (!isRecord(value) || !isRecord(value.options)) {
		return false;
	}
	const { options } = value;
	switch (value.type) {
		case SyncMessageType.BindLocalPeer:
			return typeof options.existingPeerId === "string";
		case SyncMessageType.ListBindings:
			return true;
		case SyncMessageType.UpsertBinding:
			return (
				typeof options.libraryId === "string" &&
				typeof options.localAnchorExternalId === "string" &&
				typeof options.localAnchorTitle === "string"
			);
		case SyncMessageType.DeleteBinding:
			return typeof options.bindingId === "string";
		case SyncMessageType.PreviewPlan:
			return (
				syncBindingRefSchema.allows(options.binding) &&
				(options.directionOverride == null ||
					syncDirectionSchema.allows(options.directionOverride)) &&
				(options.selection === undefined ||
					syncSelectionSchema.allows(options.selection))
			);
		case SyncMessageType.ResolvePlan:
			return (
				typeof options.planId === "string" &&
				isRecord(options.request) &&
				Array.isArray(options.request.itemResolutions) &&
				(options.request.clearResolutions === undefined ||
					typeof options.request.clearResolutions === "boolean") &&
				(options.request.resetItemIds === undefined ||
					(Array.isArray(options.request.resetItemIds) &&
						options.request.resetItemIds.every(
							(itemId) => typeof itemId === "string",
						)))
			);
		case SyncMessageType.ReopenPreview:
		case SyncMessageType.ApplyPlan:
			return (
				typeof options.planId === "string" &&
				syncBindingRefSchema.allows(options.binding)
			);
		default:
			return false;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isLocalSyncMaintenanceMessage(
	value: unknown,
): value is Exclude<SyncRequest, ScheduledSyncMessage | LocalSyncMessage> {
	return (
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		(value.type === SyncMessageType.GetLocalSyncStatus ||
			// An implied mode could write where a dry run was meant.
			(value.type === SyncMessageType.RebuildMappings &&
				"dryRun" in value &&
				typeof value.dryRun === "boolean"))
	);
}
