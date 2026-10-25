import { LocalBookmarkSync } from "@ethaxon/amagi-app-core/app/ports";
import { loadInstallationForWeb } from "@ethaxon/amagi-app-core/installation";
import { describe, expect, it, vi } from "vitest";
import {
	createTestExtensionPageApi,
	resolveWithExtensionPageApi,
} from "../../pages/__tests__/browser-api.fixture";
import { ExtensionLocalBookmarkSyncLive } from "../local-bookmark-client";
import { isSyncRequest, SyncMessageType } from "../messages";
import { createTestSyncMessageHandler } from "./message-handler.fixture";

describe("manual sync background requests", () => {
	it("reads the sync status through the background", async () => {
		const status = { status: "idle", message: "local bookmark sync is idle" };
		const sendMessage = vi.fn(async () => status);
		const client = resolveWithExtensionPageApi(
			LocalBookmarkSync,
			ExtensionLocalBookmarkSyncLive,
			createTestExtensionPageApi({ runtime: { sendMessage } }),
		);
		await expect(client.readStatus?.()).resolves.toEqual(status);
		expect(sendMessage.mock.calls).toEqual([
			[{ type: SyncMessageType.GetLocalSyncStatus }],
		]);
	});

	it("sends binding and plan calls to the background and unwraps what they resolve to", async () => {
		const sent: unknown[] = [];
		const client = resolveWithExtensionPageApi(
			LocalBookmarkSync,
			ExtensionLocalBookmarkSyncLive,
			createTestExtensionPageApi({
				runtime: {
					sendMessage: async (message: unknown) => {
						expect(isSyncRequest(message)).toBe(true);
						sent.push(message);
						return { ok: true, result: "answer" };
					},
				},
			}),
		);
		const binding = {
			id: "binding-1",
			libraryId: "library-1",
			profileId: null,
			remoteSubtreeRootId: "root",
			localAnchorExternalId: "1",
		};
		const input = {
			libraryId: "library-1",
			localAnchorExternalId: "1",
			localAnchorKind: "toolbar",
			localAnchorTitle: "Bar",
		} as const;
		const request = {
			itemResolutions: [],
			wrapperDecision: "flatten_wrapper_locally",
			bulkAction: null,
			clearResolutions: true,
			resetItemIds: ["entity:1"],
		} as const;

		await expect(client.listBindings()).resolves.toBe("answer");
		await client.upsertBinding(input);
		await client.deleteBinding({ bindingId: "binding-1" });
		await client.preview({ binding });
		await client.resolve({
			planId: "plan-1",
			request: { ...request, itemResolutions: [], resetItemIds: ["entity:1"] },
		});
		await client.applyAndAck({ planId: "plan-1", binding });
		expect(sent).toEqual([
			{ type: SyncMessageType.ListBindings, options: {} },
			{ type: SyncMessageType.UpsertBinding, options: input },
			{
				type: SyncMessageType.DeleteBinding,
				options: { bindingId: "binding-1" },
			},
			{ type: SyncMessageType.PreviewPlan, options: { binding } },
			{
				type: SyncMessageType.ResolvePlan,
				options: { planId: "plan-1", request },
			},
			{
				type: SyncMessageType.ApplyPlan,
				options: { planId: "plan-1", binding },
			},
		]);
	});

	it("rejects binding and plan calls with the background's reason", async () => {
		const answers: unknown[] = [
			{
				status: "error",
				code: "plan_stale",
				message: "head moved",
			},
			undefined,
		];
		const client = resolveWithExtensionPageApi(
			LocalBookmarkSync,
			ExtensionLocalBookmarkSyncLive,
			createTestExtensionPageApi({
				runtime: { sendMessage: async () => answers.shift() },
			}),
		);
		await expect(client.listBindings()).rejects.toMatchObject({
			code: "plan_stale",
			message: "head moved",
		});
		await expect(client.listBindings()).rejects.toThrow(
			"did not return a sync response",
		);
	});

	it.each([
		{ type: SyncMessageType.ListBindings },
		{ type: SyncMessageType.UpsertBinding, options: {} },
		{ type: SyncMessageType.DeleteBinding, options: {} },
		{
			type: SyncMessageType.PreviewPlan,
			options: { binding: { id: "binding-1" } },
		},
		{
			type: SyncMessageType.ResolvePlan,
			options: { planId: "plan-1", request: {} },
		},
		{
			type: SyncMessageType.ResolvePlan,
			options: {
				planId: "plan-1",
				request: { itemResolutions: [], clearResolutions: "yes" },
			},
		},
		{
			type: SyncMessageType.ResolvePlan,
			options: {
				planId: "plan-1",
				request: { itemResolutions: [], resetItemIds: [1] },
			},
		},
		{
			type: SyncMessageType.ApplyPlan,
			options: { planId: "plan-1" },
		},
	])("does not take an incomplete $type for a message", (message) => {
		expect(isSyncRequest(message)).toBe(false);
	});
});

describe("mapping rebuild requests from extension pages", () => {
	const result = {
		dryRun: true,
		libraryId: "library-1",
		libraryName: "Daily",
		currentClock: 14,
		summary: {
			preservedMappings: 5,
			createdMappings: 3,
			prunedMappings: 1,
			unmatchedServerNodes: 2,
			unmatchedLocalNodes: 1,
		},
	};

	it("sends amagi.sync.rebuild and returns its result", async () => {
		const sendMessage = vi.fn(async () => result);
		const client = resolveWithExtensionPageApi(
			LocalBookmarkSync,
			ExtensionLocalBookmarkSyncLive,
			createTestExtensionPageApi({ runtime: { sendMessage } }),
		);
		await expect(
			client.rebuildPeerMappings?.({ dryRun: true }),
		).resolves.toEqual(result);
		await client.rebuildPeerMappings?.();
		expect(sendMessage.mock.calls).toEqual([
			[{ type: "amagi.sync.rebuild", dryRun: true }],
			[{ type: "amagi.sync.rebuild", dryRun: false }],
		]);
	});

	it("rejects with what the background reports", async () => {
		const client = resolveWithExtensionPageApi(
			LocalBookmarkSync,
			ExtensionLocalBookmarkSyncLive,
			createTestExtensionPageApi({
				runtime: {
					sendMessage: async () => ({
						status: "error",
						code: "profile_disabled",
						message: "profile is disabled",
					}),
				},
			}),
		);
		await expect(client.rebuildPeerMappings?.()).rejects.toMatchObject({
			code: "profile_disabled",
			message: "profile is disabled",
		});
	});

	it("accepts only messages that say whether they are a dry run", async () => {
		const type = SyncMessageType.RebuildMappings;
		expect(isSyncRequest({ type, dryRun: true })).toBe(true);
		expect(isSyncRequest({ type })).toBe(false);
		await expect(
			createTestSyncMessageHandler({
				loadInstallation: loadInstallationForWeb,
				browser: {},
			}).handleMessage({ type }),
		).resolves.toMatchObject({ message: "unsupported extension message" });
	});
});
