import type { StorageArea } from "@ethaxon/amagi-app-core/storage";
import {
	defaultSyncSchedule,
	emptySyncScanSummary,
	isScheduleIntervalMinutes,
	parseSyncScanSummary,
	parseSyncSchedule,
	redactSensitiveText,
	type ScheduledSyncState,
	SyncApiError,
	type SyncPreset,
	type SyncProfileView,
	SyncScanStatus,
	type SyncScanSummary,
	type SyncSchedule,
} from "@ethaxon/amagi-app-core/sync";
import { isEqual } from "es-toolkit/predicate";
import { type ScheduledSyncMessage, SyncMessageType } from "./messages";
export const SCAN_ALARM_NAME = "amagi-scheduled-scan";
export const SCAN_SETTINGS_STORAGE_KEY = "amagi.extension.scan.settings";
export const SCAN_SUMMARY_STORAGE_KEY = "amagi.extension.scan.summary";

/** Colours of the toolbar badge, which no theme token reaches. */
export const ScanBadgeColor = {
	Conflict: "#B45309",
	Pending: "#4E6E6A",
} as const;

interface StoredSyncSchedule extends SyncSchedule {
	/** Once someone has set it, a sync profile no longer changes it. */
	setByUser: boolean;
}

interface BadgeApi {
	setBadgeText(details: { text: string }): unknown;
	setBadgeBackgroundColor(details: { color: string }): unknown;
}

export interface SyncSchedulerExtensionApi {
	alarms?: {
		create(name: string, info: { periodInMinutes: number }): unknown;
		get(name: string): Promise<{ periodInMinutes?: number } | undefined>;
		clear(name: string): Promise<unknown>;
		onAlarm: { addListener(handler: (alarm: { name: string }) => void): void };
	};
	action?: BadgeApi;
	/** Manifest V2. */
	browserAction?: BadgeApi;
}

export interface SyncSchedulerOptions {
	browser: SyncSchedulerExtensionApi;
	storage: StorageArea;
	runSync: (
		preset: SyncPreset,
		automatic: boolean,
	) => Promise<Pick<
		SyncScanSummary,
		"openConflicts" | "plannedChanges"
	> | null>;
	now?: () => Temporal.Instant;
}

export class SyncScheduler {
	private running: Promise<void> | null = null;

	constructor(private readonly options: SyncSchedulerOptions) {}

	async handleAlarm(alarm: { name: string }): Promise<void> {
		if (alarm.name === SCAN_ALARM_NAME && (await this.loadSettings()).enabled) {
			await this.scan(true);
		}
	}

	handleMessage(message: ScheduledSyncMessage): Promise<ScheduledSyncState> {
		switch (message.type) {
			case SyncMessageType.GetScheduledSyncState:
				return this.readStatus();
			case SyncMessageType.RunScanNow:
				return this.scan().then(() => this.loadStatus());
			case SyncMessageType.UpdateSyncSchedule:
				return this.updateSchedule(message);
		}
	}

	/** Follows the schedule of the profile a sync just used, unless overridden. */
	async adoptProfile(
		profile: Pick<SyncProfileView, "mode" | "scheduleIntervalMinutes">,
	): Promise<void> {
		const settings = await this.loadSettings();
		if (settings.setByUser) {
			return;
		}
		const enabled =
			profile.mode === "scheduled" && this.options.browser.alarms !== undefined;
		const interval = profile.scheduleIntervalMinutes;
		const next: StoredSyncSchedule = {
			...settings,
			enabled,
			intervalMinutes:
				enabled && interval !== null && isScheduleIntervalMinutes(interval)
					? interval
					: defaultSyncSchedule.intervalMinutes,
		};
		if (
			next.enabled === settings.enabled &&
			next.intervalMinutes === settings.intervalMinutes
		) {
			return;
		}
		await this.applySettings(next);
	}

	/** A sync changed what the badge counts, so a scan begun before it is too old. */
	refreshAfterSync(): Promise<void> {
		const previous = this.running;
		return this.track(async () => {
			await previous;
			const { enabled, plannedChanges, openConflicts } =
				await this.loadStatus();
			if (enabled || plannedChanges > 0 || openConflicts > 0) {
				await this.performScan();
			}
		});
	}

	async restore(): Promise<void> {
		const settings = await this.loadSettings();
		await this.syncAlarm(settings);
		await this.renderBadge(await this.loadSummary());
	}

	/** A scan that is under way is about to change the answer. */
	private async readStatus(): Promise<ScheduledSyncState> {
		await this.running;
		return this.loadStatus();
	}

	private async updateSchedule(
		schedule: SyncSchedule,
	): Promise<ScheduledSyncState> {
		const parsed = parseSyncSchedule(schedule);
		if (!parsed) {
			throw new Error("The interval has to be 5 to 1440 whole minutes.");
		}
		if (parsed.enabled && !this.options.browser.alarms) {
			throw new Error("browser alarms API is unavailable.");
		}
		// It may be about to adopt a profile's schedule over this one.
		await this.running;
		const previous = await this.loadSettings();
		await this.applySettings({ ...parsed, setByUser: true });
		if (!parsed.enabled || !isEqual(previous.preset, parsed.preset)) {
			// Counts describe a single preset, even when the alarm interval stays the same.
			await this.saveSummary(emptySyncScanSummary);
		}
		return this.loadStatus();
	}

	private async applySettings(settings: StoredSyncSchedule): Promise<void> {
		await this.options.storage.setJson(SCAN_SETTINGS_STORAGE_KEY, settings);
		await this.syncAlarm(settings);
	}

	/** Leaves a matching alarm alone, so a restart does not postpone it. */
	private async syncAlarm(settings: StoredSyncSchedule): Promise<void> {
		const { alarms } = this.options.browser;
		if (!alarms) {
			return;
		}
		if (!settings.enabled) {
			await alarms.clear(SCAN_ALARM_NAME);
			return;
		}
		const current = await alarms.get(SCAN_ALARM_NAME);
		if (current?.periodInMinutes !== settings.intervalMinutes) {
			await alarms.create(SCAN_ALARM_NAME, {
				periodInMinutes: settings.intervalMinutes,
			});
		}
	}

	/** One at a time: an alarm and a click share the same run. */
	private scan(alarm = false): Promise<void> {
		return this.running ?? this.track(() => this.performScan(alarm));
	}

	/** Whoever waits for a run reads what it stored, so its failure stays here. */
	private track(run: () => Promise<void>): Promise<void> {
		const tracked: Promise<void> = run()
			.catch(() => undefined)
			.finally(() => {
				if (this.running === tracked) {
					this.running = null;
				}
			});
		this.running = tracked;
		return tracked;
	}

	private async performScan(alarm = false): Promise<void> {
		const lastScanAt = (
			this.options.now?.() ?? Temporal.Now.instant()
		).toString({ fractionalSecondDigits: 3 });
		try {
			const settings = await this.loadSettings();
			if (!settings.preset) {
				await this.saveSummary({
					...emptySyncScanSummary,
					lastScanAt,
					status: SyncScanStatus.PresetRequired,
				});
				return;
			}
			const counts = await this.options.runSync(
				settings.preset,
				alarm && settings.enabled && settings.autoApply === true,
			);
			await this.saveSummary(
				counts
					? {
							...counts,
							status: SyncScanStatus.Ok,
							lastScanAt,
							lastError: null,
						}
					: signedOut(lastScanAt),
			);
		} catch (error) {
			if (error instanceof SyncApiError && error.status === 401) {
				await this.saveSummary(signedOut(lastScanAt));
				return;
			}
			// What was known stays true until a scan says otherwise.
			await this.saveSummary({
				...(await this.loadSummary()),
				lastScanAt,
				status: SyncScanStatus.Error,
				lastError: redactSensitiveText(
					error instanceof Error ? error.message : String(error),
				),
			});
		}
	}

	private async saveSummary(summary: SyncScanSummary): Promise<void> {
		await this.options.storage.setJson(SCAN_SUMMARY_STORAGE_KEY, summary);
		await this.renderBadge(summary);
	}

	private async renderBadge(summary: SyncScanSummary): Promise<void> {
		const badge =
			this.options.browser.action ?? this.options.browser.browserAction;
		const { text, color } = scanBadge(summary);
		if (color) {
			await badge?.setBadgeBackgroundColor({ color });
		}
		await badge?.setBadgeText({ text });
	}

	private async loadStatus(): Promise<ScheduledSyncState> {
		const [settings, summary] = await Promise.all([
			this.loadSettings(),
			this.loadSummary(),
		]);
		return {
			enabled: settings.enabled,
			intervalMinutes: settings.intervalMinutes,
			autoApply: settings.autoApply,
			preset: settings.preset,
			...summary,
		};
	}

	private async loadSettings(): Promise<StoredSyncSchedule> {
		const stored = await this.options.storage.getJson<
			Partial<StoredSyncSchedule>
		>(SCAN_SETTINGS_STORAGE_KEY);
		const schedule = parseSyncSchedule(stored);
		return schedule
			? { ...schedule, setByUser: stored?.setByUser === true }
			: { ...defaultSyncSchedule, setByUser: false };
	}

	private async loadSummary(): Promise<SyncScanSummary> {
		return (
			parseSyncScanSummary(
				await this.options.storage.getJson(SCAN_SUMMARY_STORAGE_KEY),
			) ?? emptySyncScanSummary
		);
	}
}

export function scanBadge(
	counts: Pick<SyncScanSummary, "openConflicts" | "plannedChanges">,
): { text: string; color: string | null } {
	const changes =
		counts.plannedChanges > 9 ? "9+" : String(counts.plannedChanges || "");
	if (counts.openConflicts)
		return { text: `!${changes}`, color: ScanBadgeColor.Conflict };
	return { text: changes, color: changes ? ScanBadgeColor.Pending : null };
}

function signedOut(lastScanAt: string | null): SyncScanSummary {
	return {
		...emptySyncScanSummary,
		lastScanAt,
		status: SyncScanStatus.SignInRequired,
	};
}
