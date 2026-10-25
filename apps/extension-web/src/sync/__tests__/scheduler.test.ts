import { ScheduledSync } from "@ethaxon/amagi-app-core/app/ports";
import { loadInstallationForWeb } from "@ethaxon/amagi-app-core/installation";
import { describe, expect, it, vi } from "vitest";
import {
	createTestExtensionPageApi,
	resolveWithExtensionPageApi,
} from "../../pages/__tests__/browser-api.fixture";
import type { ExtensionStorageApiTrait } from "../../storage/api";
import { createExtensionStorageService } from "../../storage/extension-storage";
import { isScheduledSyncMessage, SyncMessageType } from "../messages";
import { ExtensionScheduledSyncLive } from "../scheduled-client";
import {
	SCAN_ALARM_NAME,
	SCAN_SETTINGS_STORAGE_KEY,
	SCAN_SUMMARY_STORAGE_KEY,
	SyncScheduler,
	type SyncSchedulerExtensionApi,
	scanBadge,
} from "../scheduler";
import { createTestSyncMessageHandler } from "./message-handler.fixture";

const NOW = "2026-12-01T00:10:00.000Z";
const preset: import("@ethaxon/amagi-app-core/sync").SyncPreset = {
	binding: {
		id: "binding",
		libraryId: "library",
		profileId: null,
		remoteSubtreeRootId: "root",
		localAnchorExternalId: "toolbar",
	},
	directionOverride: "pull",
	selection: {
		excludePaths: [],
		excludeTitles: [],
		replaceDestination: false,
	},
};

describe("scheduled sync", () => {
	function setup(
		options: { stored?: Record<string, unknown>; alarms?: boolean } = {},
	) {
		const stored: Record<string, unknown> = {
			[SCAN_SETTINGS_STORAGE_KEY]: {
				enabled: false,
				intervalMinutes: 30,
				preset,
				setByUser: false,
			},
			...options.stored,
		};
		let alarm: { periodInMinutes: number } | undefined;
		const badge = { text: "", color: "" };
		const alarms = {
			create: vi.fn((_name: string, info: { periodInMinutes: number }) => {
				alarm = info;
			}),
			get: vi.fn(async () => alarm),
			clear: vi.fn(async () => {
				alarm = undefined;
			}),
			onAlarm: { addListener: vi.fn() },
		};
		const browser: SyncSchedulerExtensionApi & ExtensionStorageApiTrait = {
			storage: {
				local: {
					get: async (key) =>
						typeof key === "string" ? { [key]: stored[key] } : { ...stored },
					set: async (items) => {
						Object.assign(stored, structuredClone(items));
					},
				},
			},
			action: {
				setBadgeText: ({ text }) => {
					badge.text = text;
				},
				setBadgeBackgroundColor: ({ color }) => {
					badge.color = color;
				},
			},
			...(options.alarms === false ? {} : { alarms }),
		};
		const runSync = vi.fn(
			async (
				_preset: typeof preset,
				_automatic: boolean,
			): Promise<{ plannedChanges: number; openConflicts: number } | null> => ({
				plannedChanges: 1,
				openConflicts: 0,
			}),
		);
		const scan = new SyncScheduler({
			storage: createExtensionStorageService(browser).local,
			browser,
			runSync,
			now: () => Temporal.Instant.from(NOW),
		});

		return {
			alarms,
			runSync,
			badge,
			browser,
			scan,
			stored,
			currentAlarm: () => alarm,
			fire: (name = SCAN_ALARM_NAME) => scan.handleAlarm({ name }),
			run: () => scan.handleMessage({ type: SyncMessageType.RunScanNow }),
			status: () =>
				scan.handleMessage({
					type: SyncMessageType.GetScheduledSyncState,
				}),
			schedule: (
				enabled: boolean,
				intervalMinutes: number,
				autoApply = false,
			) =>
				scan.handleMessage({
					type: SyncMessageType.UpdateSyncSchedule,
					preset,
					autoApply,
					enabled,
					intervalMinutes,
				}),
		};
	}

	it("delegates automatic writes only on enabled alarms and reports both counts", async () => {
		const h = setup();
		await h.schedule(true, 10, true);
		h.runSync.mockResolvedValue({ plannedChanges: 5, openConflicts: 2 });
		await expect(h.run()).resolves.toMatchObject({
			plannedChanges: 5,
			openConflicts: 2,
		});
		expect(h.runSync).toHaveBeenLastCalledWith(preset, false);
		expect(h.badge.text).toBe("!5");
		await h.fire();
		expect(h.runSync).toHaveBeenLastCalledWith(preset, true);
		await h.scan.refreshAfterSync();
		expect(h.runSync).toHaveBeenLastCalledWith(preset, false);
		h.runSync.mockRejectedValueOnce(new Error("offline, Bearer abc.def"));
		await expect(h.run()).resolves.toMatchObject({
			status: "error",
			lastError: "offline, Bearer [redacted]",
			plannedChanges: 5,
		});
		h.runSync.mockResolvedValueOnce(null);
		await expect(h.run()).resolves.toMatchObject({
			status: "sign_in_required",
			lastError: null,
			plannedChanges: 0,
		});
	});

	it("keeps the preset when adopting an interval and drops counts when its scope changes", async () => {
		const h = setup();
		await h.scan.adoptProfile({
			mode: "scheduled",
			scheduleIntervalMinutes: 10,
		});
		await h.fire();
		expect(h.runSync).toHaveBeenCalledWith(preset, false);
		expect(h.badge.text).toBe("1");
		await expect(
			h.scan.handleMessage({
				type: SyncMessageType.UpdateSyncSchedule,
				enabled: true,
				intervalMinutes: 10,
				preset: { ...preset, directionOverride: "push" },
			}),
		).resolves.toMatchObject({
			plannedChanges: 0,
			openConflicts: 0,
			lastScanAt: null,
		});
		expect(h.badge.text).toBe("");
	});
	it("waits for a saved preset before running a scheduled comparison", async () => {
		const h = setup({
			stored: {
				[SCAN_SETTINGS_STORAGE_KEY]: { enabled: true, intervalMinutes: 10 },
			},
		});
		await h.fire();
		expect(h.runSync).not.toHaveBeenCalled();
		await expect(h.status()).resolves.toMatchObject({
			status: "preset_required",
			lastError: null,
		});
	});
	it("schedules, reschedules, and clears its alarm", async () => {
		const host = setup();
		await host.scan.restore();
		await expect(host.schedule(true, 15)).resolves.toMatchObject({
			enabled: true,
			intervalMinutes: 15,
		});
		expect(host.alarms.create).toHaveBeenLastCalledWith(
			"amagi-scheduled-scan",
			{ periodInMinutes: 15 },
		);
		await host.schedule(true, 60);
		expect(host.currentAlarm()).toEqual({ periodInMinutes: 60 });

		await host.fire("another-alarm");
		await host.status();
		expect(host.runSync).not.toHaveBeenCalled();
		await host.fire();
		await vi.waitFor(() => expect(host.badge.text).toBe("1"));

		await expect(host.schedule(false, 60)).resolves.toMatchObject({
			enabled: false,
			plannedChanges: 0,
		});
		expect(host.currentAlarm()).toBeUndefined();
		expect(host.badge.text).toBe("");
		const before = host.runSync.mock.calls.length;
		await host.fire();
		await host.status();
		expect(host.runSync).toHaveBeenCalledTimes(before);
	});

	it("refuses an interval out of range, and a browser without alarms", async () => {
		const host = setup();
		for (const interval of [4, 1441, 7.5, Number.NaN]) {
			await expect(host.schedule(true, interval)).rejects.toThrow("5 to 1440");
		}
		expect(host.currentAlarm()).toBeUndefined();
		await expect(setup({ alarms: false }).schedule(true, 30)).rejects.toThrow(
			"alarms API is unavailable",
		);
	});

	it("restores the alarm and the badge on a start, without postponing the alarm", async () => {
		const host = setup({
			stored: {
				[SCAN_SETTINGS_STORAGE_KEY]: {
					enabled: true,
					intervalMinutes: 20,
					setByUser: true,
				},
				[SCAN_SUMMARY_STORAGE_KEY]: {
					lastScanAt: NOW,
					plannedChanges: 4,
					openConflicts: 0,
					status: "ok",
					lastError: null,
				},
			},
		});
		await host.scan.restore();
		await vi.waitFor(() => expect(host.badge.text).toBe("4"));
		expect(host.currentAlarm()).toEqual({ periodInMinutes: 20 });
		await host.scan.restore();
		await vi.waitFor(() => expect(host.alarms.get).toHaveBeenCalledTimes(2));
		expect(host.alarms.create).toHaveBeenCalledOnce();
		expect(host.runSync).not.toHaveBeenCalled();
	});

	it("ignores stored values it cannot have written", async () => {
		const host = setup({
			stored: {
				[SCAN_SETTINGS_STORAGE_KEY]: { enabled: true, intervalMinutes: 1 },
				[SCAN_SUMMARY_STORAGE_KEY]: { openConflicts: "many" },
			},
		});
		await expect(host.status()).resolves.toMatchObject({
			enabled: false,
			intervalMinutes: 30,
			openConflicts: 0,
		});
	});

	it("shares concurrent scan requests", async () => {
		const host = setup();
		await Promise.all([host.run(), host.run(), host.status()]);
		expect(host.runSync).toHaveBeenCalledTimes(1);
	});
	it("answers its messages through the background and the host client", async () => {
		const host = setup();
		const syncHandler = createTestSyncMessageHandler({
			loadInstallation: loadInstallationForWeb,
			browser: host.browser,
			scheduler: host.scan,
		});
		const client = resolveWithExtensionPageApi(
			ScheduledSync,
			ExtensionScheduledSyncLive,
			createTestExtensionPageApi({
				runtime: {
					// As the entrypoint does, a failure becomes an error response.
					sendMessage: (message: unknown) =>
						syncHandler.handleMessage(message).catch((error: Error) => ({
							status: "error",
							message: error.message,
						})),
				},
			}),
		);

		await expect(client.readStatus()).resolves.toMatchObject({
			status: "idle",
		});
		await expect(
			client.updateSchedule({ enabled: true, intervalMinutes: 10, preset }),
		).resolves.toMatchObject({ enabled: true, intervalMinutes: 10 });
		await expect(client.scanNow()).resolves.toMatchObject({
			plannedChanges: 1,
			status: "ok",
		});
		await expect(
			client.updateSchedule({ enabled: true, intervalMinutes: 1 }),
		).rejects.toThrow("5 to 1440");
		await expect(
			resolveWithExtensionPageApi(
				ScheduledSync,
				ExtensionScheduledSyncLive,
				createTestExtensionPageApi(),
			).readStatus(),
		).rejects.toThrow("did not return a scan response");
	});

	it("accepts only complete scheduling messages", () => {
		const type = SyncMessageType.UpdateSyncSchedule;
		expect(
			isScheduledSyncMessage({
				type: SyncMessageType.GetScheduledSyncState,
			}),
		).toBe(true);
		expect(
			isScheduledSyncMessage({ type, enabled: true, intervalMinutes: 5 }),
		).toBe(true);
		expect(isScheduledSyncMessage({ type, enabled: true })).toBe(false);
		expect(
			isScheduledSyncMessage({
				type,
				enabled: true,
				intervalMinutes: 5,
				preset: {},
			}),
		).toBe(false);
		expect(isScheduledSyncMessage({ type: SyncMessageType.ApplyPlan })).toBe(
			false,
		);
	});
});

describe("scan badge", () => {
	it.each([
		[0, 0, ""],
		[1, 0, "1"],
		[9, 0, "9"],
		[10, 0, "9+"],
		[10, 1, "!9+"],
		[0, 1, "!"],
	])("for %i changes and %i conflicts is %j", (plannedChanges, openConflicts, text) => {
		expect(scanBadge({ plannedChanges, openConflicts }).text).toBe(text);
	});
});
