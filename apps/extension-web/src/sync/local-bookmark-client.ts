import { LocalBookmarkSync } from "@ethaxon/amagi-app-core/app/ports";
import type { LocalBookmarkSyncClient } from "@ethaxon/amagi-app-core/sync";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ExtensionPageApi } from "../pages/browser-api";
import { SyncMessageType } from "./messages";
import {
	requestLocalSync,
	requestLocalSyncStatus,
	requestRebuildMappings,
} from "./requests";

export const ExtensionLocalBookmarkSyncLive = Layer.effect(
	LocalBookmarkSync,
	Effect.gen(function* () {
		const browserApi = yield* ExtensionPageApi;
		return {
			bindLocalPeer: (existingPeerId) =>
				requestLocalSync<typeof SyncMessageType.BindLocalPeer>(browserApi, {
					type: SyncMessageType.BindLocalPeer,
					options: { existingPeerId },
				}),
			readStatus: () => requestLocalSyncStatus(browserApi),
			rebuildPeerMappings: (options) =>
				requestRebuildMappings(browserApi, {
					dryRun: options?.dryRun ?? false,
				}),
			listBookmarkAnchors: async () => {
				const { listBookmarkAnchors } = await import(
					"../bookmarks/tree-reader"
				);
				return listBookmarkAnchors(browserApi);
			},
			listBindings: (options) =>
				requestLocalSync<typeof SyncMessageType.ListBindings>(browserApi, {
					type: SyncMessageType.ListBindings,
					options: options ?? {},
				}),
			upsertBinding: (options) =>
				requestLocalSync<typeof SyncMessageType.UpsertBinding>(browserApi, {
					type: SyncMessageType.UpsertBinding,
					options,
				}),
			deleteBinding: (options) =>
				requestLocalSync<typeof SyncMessageType.DeleteBinding>(browserApi, {
					type: SyncMessageType.DeleteBinding,
					options,
				}),
			reopenPreview: (options) =>
				requestLocalSync<typeof SyncMessageType.ReopenPreview>(browserApi, {
					type: SyncMessageType.ReopenPreview,
					options,
				}),
			preview: (options) =>
				requestLocalSync<typeof SyncMessageType.PreviewPlan>(browserApi, {
					type: SyncMessageType.PreviewPlan,
					options,
				}),
			resolve: (options) =>
				requestLocalSync<typeof SyncMessageType.ResolvePlan>(browserApi, {
					type: SyncMessageType.ResolvePlan,
					options,
				}),
			applyAndAck: (options) =>
				requestLocalSync<typeof SyncMessageType.ApplyPlan>(browserApi, {
					type: SyncMessageType.ApplyPlan,
					options,
				}),
		} satisfies LocalBookmarkSyncClient;
	}),
);
