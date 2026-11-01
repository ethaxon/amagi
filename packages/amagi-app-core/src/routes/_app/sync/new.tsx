import {
	createFileRoute,
	useNavigate,
	useRouter,
} from "@tanstack/solid-router";
import { type } from "arktype";
import { createMemo, onSettled, Show } from "solid-js";
import type { AppCoreCreateSyncProfileInput } from "../../../api-client";
import {
	ScheduleIntervalMinutes,
	SyncConflictPolicy,
	SyncProfileMode,
} from "../../../api-client";
import { Field } from "../../../components/ui/field";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import { useI18n } from "../../../i18n";
import { SyncDirection, syncDirectionSchema } from "../../../sync";
import { draftSchema, useDraft } from "../../../view-session";
import {
	useSyncProfileMutation,
	useSyncProfiles,
} from "../-sync/profile-queries";
import {
	directionOptions,
	intervalError,
	modeLabels,
	modeOrder,
	parseInterval,
} from "../-sync/sync-labels";

const profileSchema = draftSchema({
	name: "string",
	direction: syncDirectionSchema,
	mode: type.enumerated(...Object.values(SyncProfileMode)),
	interval: "string",
});
export const Route = createFileRoute("/_app/sync/new")({
	staticData: { resume: true },
	component: NewSyncProfileRoute,
});

function NewSyncProfileRoute() {
	const { history } = useRouter();
	const navigate = useNavigate();
	const { profiles } = useSyncProfiles();
	const mutation = useSyncProfileMutation();
	const { t } = useI18n();
	const form = useDraft(() => ({
		key: "create",
		schema: profileSchema,
		base: {
			name: "",
			direction: SyncDirection.Bidirectional as SyncDirection,
			mode: SyncProfileMode.Manual as SyncProfileMode,
			interval: String(ScheduleIntervalMinutes.Default),
		},
	}));
	const [name, setName] = form.field("name");
	const [direction, setDirection] = form.field("direction");
	const [mode, setMode] = form.field("mode");
	const [interval, setInterval] = form.field("interval");
	const scheduled = () => mode() === SyncProfileMode.Scheduled;
	const intervalInvalid = createMemo(
		() => scheduled() && parseInterval(interval()) === null,
	);
	let nameInput!: HTMLInputElement;
	// `autofocus` only counts while the document loads.
	onSettled(() => nameInput.focus());

	// Outside the mutation's transaction, which holds its writes until every
	// refetch it triggers has landed.
	const createProfile = (input: AppCoreCreateSyncProfileInput) => {
		mutation.mutate({ kind: "create-profile", input }).then(
			({ profile }) => {
				void navigate({
					params: { profileId: profile.id },
					replace: true,
					to: "/sync/$profileId",
				});
			},
			() => undefined,
		);
	};

	return (
		<div class="page-gutter @min-[40rem]/page:pl-1">
			<section class="surface panel-padding max-w-2xl">
				<h3 class="section-title mb-4">{t("sync.newProfile")}</h3>
				<form
					class="form-stack"
					onSubmit={(event) => {
						event.preventDefault();
						const trimmed = name().trim();
						if (trimmed && !intervalInvalid()) {
							createProfile({
								name: trimmed,
								mode: mode(),
								...(scheduled()
									? { scheduleIntervalMinutes: parseInterval(interval()) }
									: {}),
								defaultDirection: direction(),
								conflictPolicy: SyncConflictPolicy.Manual,
							});
						}
					}}
				>
					<Field for="sync-create-profile-name" label={t("sync.name")}>
						<input
							autocomplete="off"
							ref={nameInput}
							class="input w-full"
							id="sync-create-profile-name"
							onInput={(event) => setName(event.currentTarget.value)}
							type="text"
							value={name()}
						/>
					</Field>
					<SegmentedControl
						legend={t("sync.mode")}
						name="sync-create-profile-mode"
						onChange={setMode}
						options={modeOrder.map((value) => ({
							value,
							label: t(modeLabels[value]),
						}))}
						showLegend
						value={mode()}
					/>
					<Show when={scheduled()}>
						<Field
							error={intervalInvalid() ? intervalError(t) : null}
							for="sync-create-profile-interval"
							hint={t("sync.profileScheduleHint")}
							label={t("sync.scheduleIntervalMinutes")}
						>
							<input
								aria-invalid={intervalInvalid() ? "true" : undefined}
								class="input w-32 tabular-nums"
								id="sync-create-profile-interval"
								max={ScheduleIntervalMinutes.Max}
								min={ScheduleIntervalMinutes.Min}
								onInput={(event) => setInterval(event.currentTarget.value)}
								type="number"
								value={interval()}
							/>
						</Field>
					</Show>
					<SegmentedControl
						legend={t("sync.defaultDirection")}
						name="sync-create-profile-direction"
						onChange={setDirection}
						options={directionOptions.map((option) => ({
							...option,
							label: t(option.label),
						}))}
						showLegend
						value={direction()}
					/>
					<div class="action-group">
						<button
							class="btn btn-primary btn-sm"
							disabled={
								mutation.isPending || name().trim() === "" || intervalInvalid()
							}
							type="submit"
						>
							{t("sync.createProfile")}
						</button>
						<Show when={profiles().length > 0}>
							<button
								class="btn btn-ghost btn-sm"
								onClick={() =>
									history.canGoBack()
										? history.back()
										: void navigate({ to: "/sync" })
								}
								type="button"
							>
								{t("common.cancel")}
							</button>
						</Show>
					</div>
				</form>
			</section>
		</div>
	);
}
