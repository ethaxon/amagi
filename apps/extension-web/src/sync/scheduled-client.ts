import { ScheduledSync } from "@ethaxon/amagi-app-core/app/ports";
import {
	parseScheduledSyncState,
	type ScheduledSyncClient,
} from "@ethaxon/amagi-app-core/sync";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ExtensionPageApi } from "../pages/browser-api";
import { syncResponseError } from "./local-status";
import { type ScheduledSyncMessage, SyncMessageType } from "./messages";

export const ExtensionScheduledSyncLive = Layer.effect(
	ScheduledSync,
	Effect.gen(function* () {
		const browserApi = yield* ExtensionPageApi;
		const send = async (message: ScheduledSyncMessage) => {
			const response = await browserApi.runtime.sendMessage(message);
			const status = parseScheduledSyncState(response);
			if (status) {
				return status;
			}
			throw syncResponseError(
				response,
				"extension background worker did not return a scan response.",
			);
		};
		return {
			readStatus: () => send({ type: SyncMessageType.GetScheduledSyncState }),
			scanNow: () => send({ type: SyncMessageType.RunScanNow }),
			updateSchedule: (schedule) =>
				send({
					type: SyncMessageType.UpdateSyncSchedule,
					...schedule,
				}),
		} satisfies ScheduledSyncClient;
	}),
);
