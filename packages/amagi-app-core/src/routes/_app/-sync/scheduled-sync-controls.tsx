import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { createMemo, createSignal, Show, snapshot } from "solid-js";
import { ScheduleIntervalMinutes } from "../../../api-client";
import { StatusText, StatusTone } from "../../../components/ui/status-text";
import { Timestamp } from "../../../components/ui/timestamp";
import { useI18n } from "../../../i18n";
import {
	type ScheduledSyncClient,
	type ScheduledSyncState,
	SyncScanStatus,
	type SyncSchedule,
} from "../../../sync";
import { intervalError, parseInterval } from "./sync-labels";

/** The schedule and the last outcome of this browser's scheduled sync. */
export function ScheduledSyncControls(props: {
	client: ScheduledSyncClient;
	queryKey: readonly string[];
	status: ScheduledSyncState | null;
	error: Error | null;
}) {
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const status = () => props.status;
	const scanMutation = useMutation(() => ({
		mutationFn: (schedule: SyncSchedule | null) =>
			schedule ? props.client.updateSchedule(schedule) : props.client.scanNow(),
		onSuccess: (next) => {
			queryClient.setQueryData<ScheduledSyncState>(props.queryKey, next);
		},
	}));
	const run = (schedule: SyncSchedule | null) => {
		scanMutation.mutate(schedule).catch(() => setEnabled(savedEnabled()));
	};

	const savedEnabled = createMemo(() => status()?.enabled ?? false);
	const [enabled, setEnabled] = createSignal(() => savedEnabled());
	const savedInterval = createMemo(() =>
		String(status()?.intervalMinutes ?? ScheduleIntervalMinutes.Default),
	);
	const [interval, setInterval] = createSignal(() => savedInterval());
	const intervalInvalid = createMemo(() => parseInterval(interval()) === null);
	const busy = () => status() === null || scanMutation.isPending;
	const error = () =>
		scanMutation.error?.message ?? props.error?.message ?? null;

	return (
		<section
			aria-label={t("sync.scheduledSync")}
			class="surface panel-padding flex flex-wrap items-center gap-x-8 gap-y-4"
		>
			<div class="min-w-0 flex-1 basis-64">
				<h2 class="section-title">{t("sync.scheduledSync")}</h2>
				<p class="caption">{t("sync.scheduledDescription")}</p>
				<p aria-live="polite" class="mt-1 text-[0.8125rem]">
					<Show
						fallback={
							<span class={error() ? "text-error" : "muted"}>
								{error() ?? t("sync.readingTheLastScan")}
							</span>
						}
						when={error() === null && status()}
					>
						{(current) => <ScanOutcome status={current()} />}
					</Show>
				</p>
			</div>
			<form
				class="cluster-row"
				onSubmit={(event) => {
					event.preventDefault();
					const intervalMinutes = parseInterval(interval());
					if (intervalMinutes !== null) {
						run({
							preset: snapshot(status()?.preset),
							autoApply: status()?.autoApply,
							enabled: savedEnabled(),
							intervalMinutes,
						});
					}
				}}
			>
				{/* How often belongs to whether; applying and scanning now stand apart. */}
				<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
					<label class="flex items-center gap-2">
						<input
							checked={enabled()}
							class="toggle toggle-sm"
							disabled={busy()}
							onChange={(event) => {
								const next = event.currentTarget.checked;
								setEnabled(next);
								run({
									preset: snapshot(status()?.preset),
									autoApply: status()?.autoApply,
									enabled: next,
									intervalMinutes: Number(savedInterval()),
								});
							}}
							type="checkbox"
						/>
						{t("sync.scanInTheBackground")}
					</label>
					<div class="flex items-center gap-2">
						<label class="muted text-[0.8125rem]" for="scheduled-sync-interval">
							{t("sync.everyMinutes")}
						</label>
						<input
							aria-describedby={
								intervalInvalid() ? "scheduled-sync-error" : undefined
							}
							aria-invalid={intervalInvalid() ? "true" : undefined}
							class="input input-sm w-20 tabular-nums"
							disabled={busy()}
							id="scheduled-sync-interval"
							max={ScheduleIntervalMinutes.Max}
							min={ScheduleIntervalMinutes.Min}
							onInput={(event) => setInterval(event.currentTarget.value)}
							type="number"
							value={interval()}
						/>
						<Show when={interval() !== savedInterval()}>
							<button
								class="btn btn-tint btn-sm"
								disabled={busy() || intervalInvalid()}
								type="submit"
							>
								{t("sync.save")}
							</button>
						</Show>
					</div>
				</div>
				<label class="flex items-center gap-2">
					<input
						type="checkbox"
						class="toggle toggle-sm"
						checked={status()?.autoApply ?? false}
						disabled={busy() || !status()?.preset || !savedEnabled()}
						onChange={(e) =>
							run({
								enabled: savedEnabled(),
								intervalMinutes: Number(savedInterval()),
								preset: snapshot(status()?.preset),
								autoApply: e.currentTarget.checked,
							})
						}
					/>
					{t("sync.autoApply")}
				</label>
				<button
					class="btn btn-sm"
					disabled={busy()}
					onClick={() => run(null)}
					type="button"
				>
					{t("sync.scanNow")}
				</button>
				<Show when={intervalInvalid()}>
					<p
						class="w-full text-[0.8125rem] text-error"
						id="scheduled-sync-error"
						role="alert"
					>
						{intervalError(t)}
					</p>
				</Show>
			</form>
		</section>
	);
}

function ScanOutcome(props: { status: ScheduledSyncState }) {
	const { t } = useI18n();
	const changes = () => props.status.plannedChanges;
	const conflicts = () => props.status.openConflicts;
	const label = () => {
		switch (props.status.status) {
			case SyncScanStatus.Error:
				return t("sync.theScanFailedReason", {
					reason: props.status.lastError ?? t("sync.unknownError"),
				});
			case SyncScanStatus.Idle:
				return t("sync.notScannedYet");
			case SyncScanStatus.SignInRequired:
				return t("sync.scanSignInRequired");
			case SyncScanStatus.PresetRequired:
				return t("sync.scanPresetRequired");
			case SyncScanStatus.Ok:
				return changes() === 0 && conflicts() === 0
					? t("sync.noPlannedChanges")
					: [
							changes() > 0 &&
								t("sync.countPlannedChanges", { count: changes() }),
							conflicts() > 0 &&
								t("common.countOpenConflict", { count: conflicts() }),
						]
							.filter(Boolean)
							.join(t("common.listSeparator"));
		}
	};
	const tone = () =>
		props.status.status === SyncScanStatus.Error || conflicts() > 0
			? StatusTone.Error
			: props.status.status === SyncScanStatus.Ok
				? StatusTone.Ok
				: StatusTone.Idle;

	return (
		<>
			<StatusText label={label()} tone={tone()} wrap />
			<Show when={props.status.lastScanAt}>
				{(lastScanAt) => (
					<span class="muted ml-2">
						<Timestamp fallback="" value={lastScanAt()} />
					</span>
				)}
			</Show>
		</>
	);
}
