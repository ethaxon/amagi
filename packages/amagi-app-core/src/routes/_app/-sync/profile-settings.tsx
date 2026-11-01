import { type } from "arktype";
import { isEqual } from "es-toolkit/predicate";
import { createMemo, createSignal, Show } from "solid-js";
import type {
	AppCoreUpdateSyncProfileInput,
	SyncProfileDetailView,
} from "../../../api-client";
import {
	AppCoreLastOneErrorCode,
	apiErrorCode,
	ScheduleIntervalMinutes,
	SyncConflictPolicy,
	SyncProfileMode,
} from "../../../api-client";
import { ConfirmDialog } from "../../../components/ui/dialog";
import { Field } from "../../../components/ui/field";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import { useI18n } from "../../../i18n";
import { syncDirectionSchema } from "../../../sync/preset";
import { draftSchema, useDraft } from "../../../view-session";
import {
	directionOptions,
	intervalError,
	modeLabels,
	modeOrder,
	parseInterval,
} from "./sync-labels";

const settingsSchema = draftSchema({
	id: "string",
	name: "string",
	enabled: "boolean",
	mode: type.enumerated(...Object.values(SyncProfileMode)),
	interval: "string",
	defaultDirection: syncDirectionSchema,
	conflictPolicy: type.enumerated(...Object.values(SyncConflictPolicy)),
});
const LAST_MANUAL_PROFILE = "sync.onlyEnabledManualProfileEnable";

export const LAST_MANUAL_PROFILE_MODE = "sync.amagiKeepsAtLeastOne";

export function ProfileSettings(props: {
	profile: SyncProfileDetailView;
	busy: boolean;
	/** The server keeps at least one enabled manual profile per account. */
	lastEnabledManual: boolean;
	onSave: (input: AppCoreUpdateSyncProfileInput) => void;
	/** Rejects with what to show. */
	onDelete: (profileId: string) => Promise<void>;
}) {
	const { t } = useI18n();
	const [deleting, setDeleting] = createSignal<{
		id: string;
		name: string;
	} | null>(null);
	const [deleteError, setDeleteError] = createSignal<string | null>(null);

	const remove = async (profileId: string) => {
		setDeleteError(null);
		try {
			await props.onDelete(profileId);
			setDeleting(null);
		} catch (cause) {
			setDeleteError(
				apiErrorCode(cause) === AppCoreLastOneErrorCode.EnabledManualProfile
					? t(LAST_MANUAL_PROFILE)
					: cause instanceof Error
						? cause.message
						: String(cause),
			);
		}
	};

	const saved = createMemo(
		() => ({
			id: props.profile.id,
			name: props.profile.name,
			enabled: props.profile.enabled,
			mode: props.profile.mode,
			interval: String(
				props.profile.scheduleIntervalMinutes ??
					ScheduleIntervalMinutes.Default,
			),
			defaultDirection: props.profile.defaultDirection,
			conflictPolicy: props.profile.conflictPolicy,
		}),
		{ equals: isEqual },
	);
	const {
		values: draft,
		change,
		reset,
	} = useDraft(() => ({
		key: ["settings", saved().id],
		schema: settingsSchema,
		base: saved(),
	}));
	const dirty = createMemo(() => !isEqual(draft(), saved()));
	const scheduled = () => draft().mode === SyncProfileMode.Scheduled;
	const intervalInvalid = createMemo(
		() => scheduled() && parseInterval(draft().interval) === null,
	);
	const modeOptions = createMemo(() =>
		modeOrder.map((value) => ({
			value,
			label: t(modeLabels[value]),
			disabled: props.lastEnabledManual && value === SyncProfileMode.Scheduled,
		})),
	);

	return (
		<>
			<form
				class="form-stack"
				onSubmit={(event) => {
					event.preventDefault();
					const { id: _, name, interval, ...rest } = draft();
					const scheduleIntervalMinutes = scheduled()
						? parseInterval(interval)
						: null;
					if (!intervalInvalid()) {
						props.onSave({
							...rest,
							name: name.trim() || saved().name,
							scheduleIntervalMinutes,
						});
					}
				}}
			>
				<label class="flex items-center gap-2">
					<input
						checked={draft().enabled}
						class="toggle toggle-sm"
						onChange={(event) => {
							const enabled = event.currentTarget.checked;
							change({ enabled });
						}}
						type="checkbox"
					/>
					{draft().enabled ? t("sync.enabled") : t("sync.disabled")}
				</label>
				<div class="grid gap-4 @min-[34rem]/profile:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
					<Field for="sync-profile-name" label={t("sync.name")}>
						<input
							class="input w-full"
							id="sync-profile-name"
							onInput={(event) => {
								const name = event.currentTarget.value;
								change({ name });
							}}
							type="text"
							value={draft().name}
						/>
					</Field>
					<Field
						for="sync-profile-conflict-policy"
						label={t("sync.whenSidesDisagree")}
					>
						<select
							class="select w-full"
							id="sync-profile-conflict-policy"
							onChange={(event) => {
								const conflictPolicy = event.currentTarget
									.value as SyncProfileDetailView["conflictPolicy"];
								change({ conflictPolicy });
							}}
							value={draft().conflictPolicy}
						>
							<option value={SyncConflictPolicy.Manual}>
								{t("sync.askMe")}
							</option>
						</select>
					</Field>
				</div>
				<div class="grid gap-4 @min-[34rem]/profile:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
					<div>
						<SegmentedControl
							describedBy="sync-profile-mode-hint"
							legend={t("sync.mode")}
							name="sync-profile-mode"
							onChange={(mode) => change({ mode })}
							options={modeOptions()}
							showLegend
							value={draft().mode}
						/>
						<p class="caption" id="sync-profile-mode-hint">
							{props.lastEnabledManual
								? t(LAST_MANUAL_PROFILE_MODE)
								: scheduled()
									? t("sync.profileScheduleHint")
									: t("sync.nothingCheckedUntilPreview")}
						</p>
					</div>
					<SegmentedControl
						legend={t("sync.defaultDirection")}
						name="sync-profile-direction"
						onChange={(defaultDirection) => change({ defaultDirection })}
						options={directionOptions.map((option) => ({
							...option,
							label: t(option.label),
						}))}
						showLegend
						value={draft().defaultDirection}
					/>
				</div>
				<Show when={scheduled()}>
					<Field
						error={intervalInvalid() ? intervalError(t) : null}
						for="sync-profile-interval"
						label={t("sync.scheduleIntervalMinutes")}
					>
						<input
							aria-describedby={
								intervalInvalid() ? "sync-profile-interval-error" : undefined
							}
							aria-invalid={intervalInvalid() ? "true" : undefined}
							class="input w-32 tabular-nums"
							id="sync-profile-interval"
							max={ScheduleIntervalMinutes.Max}
							min={ScheduleIntervalMinutes.Min}
							onInput={(event) => {
								const interval = event.currentTarget.value;
								change({ interval });
							}}
							type="number"
							value={draft().interval}
						/>
					</Field>
				</Show>
				<Show when={dirty()}>
					<div class="action-group">
						<button
							class="btn btn-primary btn-sm"
							disabled={props.busy || intervalInvalid()}
							type="submit"
						>
							{t("sync.saveProfile")}
						</button>
						<button
							class="btn btn-ghost btn-sm"
							onClick={() => reset()}
							type="button"
						>
							{t("common.discard")}
						</button>
					</div>
				</Show>
			</form>
			<div class="mt-4 action-group divided-section">
				<button
					aria-describedby={
						props.lastEnabledManual ? "sync-profile-delete-hint" : undefined
					}
					class="btn btn-danger btn-sm"
					disabled={props.busy || props.lastEnabledManual}
					onClick={() => {
						setDeleteError(null);
						setDeleting({ id: saved().id, name: saved().name });
					}}
					type="button"
				>
					{t("sync.deleteProfile")}
				</button>
				<Show when={props.lastEnabledManual}>
					<p
						class="muted min-w-0 flex-1 basis-56 text-[0.8125rem]"
						id="sync-profile-delete-hint"
					>
						{t(LAST_MANUAL_PROFILE)}
					</p>
				</Show>
			</div>
			<ConfirmDialog
				busy={props.busy}
				confirmLabel={t("sync.deleteProfile")}
				destructive
				onCancel={() => setDeleting(null)}
				onConfirm={() => {
					const target = deleting();
					if (target) {
						void remove(target.id);
					}
				}}
				open={deleting() !== null}
				title={t("common.deleteName", { name: deleting()?.name ?? "" })}
			>
				{t("sync.deleteProfileWarning")}
				<Show when={deleteError()}>
					{(message) => (
						<div class="mt-4">
							<Notice
								title={t("sync.theProfileWasNotDeleted")}
								tone={NoticeTone.Error}
							>
								{message()}
							</Notice>
						</div>
					)}
				</Show>
			</ConfirmDialog>
		</>
	);
}
