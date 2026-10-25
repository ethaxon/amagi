import type {
	LocalSyncStatusView,
	RebuildMappingsResult,
} from "@ethaxon/amagi-app-core/sync";
import { LocalSyncStatus } from "@ethaxon/amagi-app-core/sync";
import type { ExtensionPageApiTrait } from "../pages/browser-api";
import { isLocalSyncStatus, syncResponseError } from "./local-status";
import {
	type LocalSyncMessage,
	type LocalSyncMessageType,
	type LocalSyncResult,
	SyncMessageType,
	type SyncRequest,
} from "./messages";

export interface SyncMessageSender {
	runtime: Pick<ExtensionPageApiTrait["runtime"], "sendMessage">;
}

/** Rejects with the background's message. */
export async function requestLocalSync<Type extends LocalSyncMessageType>(
	browser: SyncMessageSender,
	message: Extract<LocalSyncMessage, { type: Type }>,
): Promise<LocalSyncResult<Type>> {
	const response = await browser.runtime.sendMessage(message);
	if (
		typeof response === "object" &&
		response !== null &&
		"ok" in response &&
		response.ok === true &&
		"result" in response
	) {
		return response.result as LocalSyncResult<Type>;
	}
	throw syncResponseError(
		response,
		"extension background worker did not return a sync response.",
	);
}

export async function requestLocalSyncStatus(
	browser: SyncMessageSender,
): Promise<LocalSyncStatusView> {
	const response = await browser.runtime.sendMessage({
		type: SyncMessageType.GetLocalSyncStatus,
	});
	return isLocalSyncStatus(response)
		? response
		: {
				status: LocalSyncStatus.Error,
				message:
					"extension background worker did not return a status response.",
			};
}

/** Rejects with the background's message, since a rebuild has no view state to fall back to. */
export async function requestRebuildMappings(
	browser: SyncMessageSender,
	options: { dryRun: boolean },
): Promise<RebuildMappingsResult> {
	const response = await browser.runtime.sendMessage({
		type: SyncMessageType.RebuildMappings,
		dryRun: options.dryRun,
	} satisfies SyncRequest);
	if (isRebuildMappingsResult(response)) {
		return response;
	}
	throw syncResponseError(
		response,
		"extension background worker did not return a rebuild response.",
	);
}

function isRebuildMappingsResult(
	value: unknown,
): value is RebuildMappingsResult {
	return (
		typeof value === "object" &&
		value !== null &&
		"dryRun" in value &&
		typeof value.dryRun === "boolean" &&
		"summary" in value &&
		typeof value.summary === "object" &&
		value.summary !== null
	);
}
