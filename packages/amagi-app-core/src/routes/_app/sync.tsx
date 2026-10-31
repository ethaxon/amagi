import ArrowRightLeft from "@lucide/solid/icons/arrow-right-left";
import Plus from "@lucide/solid/icons/plus";
import type { JSX } from "@solidjs/web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import { createFileRoute, useNavigate } from "@tanstack/solid-router";
import { type } from "arktype";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { toast } from "solid-sonner";
import type {
	AppCoreCreateSyncProfileInput,
	AppCoreCreateSyncProfileRuleInput,
	AppCoreCreateSyncProfileTargetInput,
	AppCoreUpdateSyncProfileInput,
	AppCoreUpdateSyncProfileRuleInput,
	SyncProfileDetailView,
} from "../../api-client";
import {
	AppCoreLastOneErrorCode,
	apiAuditEventsQueryKey,
	apiConflictsQueryKey,
	apiErrorCode,
	apiSpokesQueryKey,
	apiSyncPreviewsQueryKey,
	apiSyncProfilesQueryKey,
	ScheduleIntervalMinutes,
	SyncConflictPolicy,
	SyncProfileMode,
} from "../../api-client";
import { useAppServices } from "../../app";
import { Dialog } from "../../components/ui/dialog";
import { EmptyState } from "../../components/ui/empty-state";
import { Field } from "../../components/ui/field";
import { Notice, NoticeTone } from "../../components/ui/notice";
import { Page } from "../../components/ui/page";
import { ReloadButton } from "../../components/ui/reload-button";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { type Translate, useI18n } from "../../i18n";
import { SyncDirection } from "../../sync";
import { ProfileRules } from "./-sync/profile-rules";
import {
	LAST_MANUAL_PROFILE_MODE,
	ProfileSettings,
} from "./-sync/profile-settings";
import { ProfileTargets } from "./-sync/profile-targets";
import { ProjectionSimulator } from "./-sync/projection-simulator";
import { RecentPreviews } from "./-sync/recent-previews";
import { ScheduledSyncControls } from "./-sync/scheduled-sync-controls";
import {
	describeMode,
	directionOptions,
	intervalError,
	modeLabels,
	modeOrder,
	parseInterval,
} from "./-sync/sync-labels";
import { SyncPanel } from "./-sync/sync-panel";

const RECENT_PREVIEW_LIMIT = 15;

const syncSearchSchema = type({
	"profileId?": "string | undefined",
});

export const Route = createFileRoute("/_app/sync")({
	validateSearch: syncSearchSchema,
	component: SyncRoute,
});

function SyncRoute() {
	const { t } = useI18n();
	const navigate = useNavigate({ from: "/sync" });
	const queryClient = useQueryClient();
	const {
		apiClient: client,
		localBookmarkSync: localBookmarkSyncClient,
		scheduledSync: scheduledSyncClient,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();

	const search = Route.useSearch();
	const [creatingProfile, setCreatingProfile] = createSignal(false);

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
	const profilesKey = createMemo(() =>
		apiSyncProfilesQueryKey(connectionOptions()),
	);
	const localBookmarkSyncKey = createMemo(
		() =>
			[
				"app-core",
				"local-bookmark-sync",
				connectionOptions().apiBaseUrl,
				connectionOptions().selectedAuthSource ?? "none",
			] as const,
	);

	const scheduledSyncKey = createMemo(
		() =>
			[
				"app-core",
				"scheduled-sync",
				connectionOptions().apiBaseUrl,
				connectionOptions().selectedAuthSource ?? "none",
			] as const,
	);

	const savedSchedule = useQuery(() => ({
		queryKey: scheduledSyncKey(),
		enabled: scheduledSyncClient !== null,
		staleTime: 0,
		queryFn: () => scheduledSyncClient?.readStatus() ?? null,
	}));

	const profilesQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: profilesKey(),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listSyncProfiles();
			},
			enabled: activeClient !== null,
		};
	});

	const previewsQuery = useQuery(() => {
		const activeClient = client();
		const filter = { limit: RECENT_PREVIEW_LIMIT };
		return {
			queryKey: apiSyncPreviewsQueryKey(connectionOptions(), filter),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listSyncPreviews(filter);
			},
			enabled: activeClient !== null,
		};
	});

	const previews = createMemo(() =>
		previewsQuery.isSuccess ? (previewsQuery.data ?? []) : [],
	);
	const profiles = createMemo(() =>
		profilesQuery.isSuccess ? (profilesQuery.data ?? []) : [],
	);
	const selectedProfileId = createMemo(() => {
		const list = profiles();
		const requested = search().profileId;
		return requested && list.some((profile) => profile.id === requested)
			? requested
			: (list[0]?.id ?? null);
	});
	const selectedProfile = createMemo(
		() =>
			profiles().find((profile) => profile.id === selectedProfileId()) ?? null,
	);

	type SyncMutationInput =
		| { kind: "create-profile"; input: AppCoreCreateSyncProfileInput }
		| {
				kind: "update-profile";
				profileId: string;
				input: AppCoreUpdateSyncProfileInput;
		  }
		| {
				kind: "create-target";
				profileId: string;
				input: AppCoreCreateSyncProfileTargetInput;
		  }
		| { kind: "delete-target"; profileId: string; targetId: string }
		| {
				kind: "create-rule";
				profileId: string;
				input: AppCoreCreateSyncProfileRuleInput;
		  }
		| {
				kind: "update-rule";
				profileId: string;
				ruleId: string;
				input: AppCoreUpdateSyncProfileRuleInput;
		  }
		| { kind: "delete-rule"; profileId: string; ruleId: string };

	const syncMutation = useMutation(() => ({
		mutationFn: async (input: SyncMutationInput) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			switch (input.kind) {
				case "create-profile":
					return {
						kind: input.kind,
						profile: await activeClient.createSyncProfile(input.input),
					};
				case "update-profile":
					return {
						kind: input.kind,
						profile: await activeClient.updateSyncProfile({
							profileId: input.profileId,
							input: input.input,
						}),
					};
				case "create-target":
					return {
						kind: input.kind,
						profile: await activeClient.createSyncProfileTarget({
							profileId: input.profileId,
							input: input.input,
						}),
					};
				case "delete-target":
					return {
						kind: input.kind,
						profile: await activeClient.deleteSyncProfileTarget({
							profileId: input.profileId,
							targetId: input.targetId,
						}),
					};
				case "create-rule":
					return {
						kind: input.kind,
						profile: await activeClient.createSyncProfileRule({
							profileId: input.profileId,
							input: input.input,
						}),
					};
				case "update-rule":
					return {
						kind: input.kind,
						profile: await activeClient.updateSyncProfileRule({
							profileId: input.profileId,
							ruleId: input.ruleId,
							input: input.input,
						}),
					};
				case "delete-rule":
					return {
						kind: input.kind,
						profile: await activeClient.deleteSyncProfileRule({
							profileId: input.profileId,
							ruleId: input.ruleId,
						}),
					};
			}
		},
		onSuccess: ({ kind, profile }) => {
			queryClient.setQueryData<SyncProfileDetailView[]>(
				profilesKey(),
				(current = []) => upsertSyncProfile(current, profile),
			);
			toast.success(buildMutationMessage(kind, profile, t));
		},
		onError: (error) => {
			toast.error(t("common.theChangeWasNotSaved"), {
				description:
					apiErrorCode(error) === AppCoreLastOneErrorCode.EnabledManualProfile
						? t(LAST_MANUAL_PROFILE_MODE)
						: error instanceof Error
							? error.message
							: String(error),
			});
		},
	}));

	const deleteProfileMutation = useMutation(() => ({
		mutationFn: async (profileId: string) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return activeClient.deleteSyncProfile(profileId);
		},
	}));
	const deleteProfile = async (profileId: string) => {
		const name = profiles().find((profile) => profile.id === profileId)?.name;
		await deleteProfileMutation.mutate(profileId);
		await queryClient.cancelQueries({ queryKey: profilesKey() });
		queryClient.setQueryData<SyncProfileDetailView[]>(
			profilesKey(),
			(current) => current?.filter((profile) => profile.id !== profileId),
		);
		toast.success(
			name
				? t("sync.deletedSyncProfileName", { name })
				: t("sync.syncProfileDeleted"),
		);
		for (const queryKey of [
			apiSpokesQueryKey(connectionOptions()),
			apiAuditEventsQueryKey(connectionOptions()),
		]) {
			void queryClient.invalidateQueries({ queryKey });
		}
		await navigate({ replace: true, search: {} });
	};

	// Resolving items in a draft plan only updates the preview record before apply.
	const refreshPlanPreviews = () => {
		void queryClient.invalidateQueries({
			queryKey: apiSyncPreviewsQueryKey(connectionOptions()),
		});
	};

	// A merge plan is listed as soon as it is previewed, and applying it moves cursors.
	const refreshSyncRecords = () => {
		for (const queryKey of [
			apiSyncPreviewsQueryKey(connectionOptions()),
			apiConflictsQueryKey(connectionOptions()),
			apiSpokesQueryKey(connectionOptions()),
			apiAuditEventsQueryKey(connectionOptions()),
			scheduledSyncKey(),
		]) {
			void queryClient.invalidateQueries({ queryKey });
		}
	};

	const busy = () => syncMutation.isPending || deleteProfileMutation.isPending;
	const succeeds = (mutation: Promise<unknown>) =>
		mutation.then(
			() => true,
			() => false,
		);
	const selectProfile = (profileId: string) => {
		void navigate({ replace: true, search: { profileId } });
	};

	return (
		<Page
			actions={
				<ReloadButton
					busy={profilesQuery.isFetching || previewsQuery.isFetching}
					onReload={() => {
						void profilesQuery.refetch();
						void previewsQuery.refetch();
					}}
				/>
			}
			layout="fill"
			title={t("common.sync")}
		>
			<div class="section-stack page-sections h-full overflow-y-auto overscroll-contain">
				{/* This browser's own sync: the link, and the schedule that repeats it. */}
				<Show when={localBookmarkSyncClient || scheduledSyncClient}>
					<div class="form-stack page-gutter">
						<Show when={localBookmarkSyncClient}>
							{(syncClient) => (
								<SyncPanel
									busy={busy()}
									client={syncClient()}
									savedPreset={
										savedSchedule.isSuccess
											? savedSchedule.data?.preset
											: undefined
									}
									onSavePreset={
										scheduledSyncClient
											? async (preset) => {
													const schedule =
														await scheduledSyncClient.readStatus();
													const next = await scheduledSyncClient.updateSchedule(
														{
															enabled: schedule.enabled,
															intervalMinutes: schedule.intervalMinutes,
															preset,
															autoApply: false,
														},
													);
													queryClient.setQueryData(scheduledSyncKey(), next);
												}
											: undefined
									}
									onPlanUpdated={refreshPlanPreviews}
									onRecorded={refreshSyncRecords}
									queryKey={localBookmarkSyncKey()}
								/>
							)}
						</Show>
						<Show when={scheduledSyncClient}>
							{(scanClient) => (
								<ScheduledSyncControls
									client={scanClient()}
									status={savedSchedule.isSuccess ? savedSchedule.data : null}
									error={savedSchedule.error}
									queryKey={scheduledSyncKey()}
								/>
							)}
						</Show>
					</div>
				</Show>
				<Switch>
					<Match when={profilesQuery.error}>
						{(error) => (
							<div class="page-gutter">
								<Notice
									actions={
										<button
											class="btn btn-sm"
											onClick={() => void profilesQuery.refetch()}
											type="button"
										>
											{t("common.retry")}
										</button>
									}
									title={t("sync.syncProfilesCouldNotLoaded")}
									tone={NoticeTone.Error}
								>
									{error().message}
								</Notice>
							</div>
						)}
					</Match>
					<Match when={profilesQuery.isLoading}>
						<p class="muted page-gutter" role="status">
							{t("sync.loadingProfiles")}
						</p>
					</Match>
					<Match when={profiles().length === 0}>
						<EmptyState
							actions={
								<button
									class="btn btn-primary"
									onClick={() => setCreatingProfile(true)}
									type="button"
								>
									{t("sync.createAProfile")}
								</button>
							}
							icon={<ArrowRightLeft />}
							title={t("sync.noSyncProfilesYet")}
						>
							{t("sync.profileSaysWhichPartsLibraries")}
						</EmptyState>
					</Match>
					<Match when={selectedProfile()}>
						{(profile) => (
							<div class="control-stack">
								<div class="flex items-center gap-(--cluster-gap) page-gutter">
									<h2 class="section-title flex-none">{t("sync.profiles")}</h2>
									<div class="min-w-0 flex-1 @min-[40rem]/page:hidden">
										<label class="sr-only" for="sync-profile-switcher">
											{t("sync.profile")}
										</label>
										<select
											class="select select-sm w-full"
											id="sync-profile-switcher"
											onChange={(event) =>
												selectProfile(event.currentTarget.value)
											}
											value={selectedProfileId() ?? ""}
										>
											<For each={profiles()} keyed={(profile) => profile.id}>
												{(profile) => (
													<option value={profile().id}>{profile().name}</option>
												)}
											</For>
										</select>
									</div>
									<button
										aria-label={t("sync.newProfile")}
										class="btn btn-sm ml-auto"
										onClick={() => setCreatingProfile(true)}
										title={t("sync.newProfile")}
										type="button"
									>
										<Plus aria-hidden="true" class="size-4" />
										<span class="hidden @min-[40rem]/page:inline">
											{t("sync.newProfile")}
										</span>
									</button>
								</div>
								<div class="flex">
									<nav
										aria-label={t("sync.profiles")}
										class="side-pane sticky top-0 max-h-full self-start"
									>
										<ul>
											<For each={profiles()} keyed={(entry) => entry.id}>
												{(entry) => (
													<li>
														<button
															aria-current={
																entry().id === selectedProfileId()
																	? "true"
																	: undefined
															}
															class="row w-full gap-2 px-3 text-left"
															data-selected={
																entry().id === selectedProfileId()
																	? "true"
																	: undefined
															}
															onClick={() => selectProfile(entry().id)}
															type="button"
														>
															<span class="min-w-0 flex-1 truncate">
																{entry().name}
															</span>
															<Show
																when={
																	entry().mode === SyncProfileMode.Scheduled
																}
															>
																<span class="muted flex-none text-xs">
																	{t("sync.minutesMin", {
																		minutes:
																			entry().scheduleIntervalMinutes ??
																			ScheduleIntervalMinutes.Default,
																	})}
																</span>
															</Show>
															<Show when={!entry().enabled}>
																<span class="muted flex-none text-xs">
																	{t("common.off")}
																</span>
															</Show>
														</button>
													</li>
												)}
											</For>
										</ul>
									</nav>
									<div class="@container/profile min-w-0 flex-1">
										<div class="profile-grid page-gutter @min-[40rem]/page:pl-1">
											<ProfileSection
												description={describeMode(profile(), t)}
												title={t("sync.profile")}
											>
												<ProfileSettings
													busy={busy()}
													lastEnabledManual={
														isEnabledManual(profile()) &&
														profiles().filter(isEnabledManual).length === 1
													}
													onDelete={deleteProfile}
													onSave={(input) =>
														syncMutation.mutate({
															kind: "update-profile",
															profileId: profile().id,
															input,
														})
													}
													profile={profile()}
												/>
											</ProfileSection>
											<ProfileSection
												description={t("sync.profileTargetHint")}
												title={t("sync.targets")}
											>
												<ProfileTargets
													busy={busy()}
													onAdd={(input) =>
														succeeds(
															syncMutation.mutate({
																kind: "create-target",
																profileId: profile().id,
																input,
															}),
														)
													}
													onRemove={(targetId) =>
														syncMutation.mutate({
															kind: "delete-target",
															profileId: profile().id,
															targetId,
														})
													}
													profile={profile()}
												/>
											</ProfileSection>
											<ProfileSection
												description={t("sync.checkedOrderLowestFirstLast")}
												title={t("sync.rules")}
												wide
											>
												<ProfileRules
													busy={busy()}
													onAdd={(input) =>
														succeeds(
															syncMutation.mutate({
																kind: "create-rule",
																profileId: profile().id,
																input,
															}),
														)
													}
													onDelete={(ruleId) =>
														syncMutation.mutate({
															kind: "delete-rule",
															profileId: profile().id,
															ruleId,
														})
													}
													onSave={(ruleId, input) =>
														syncMutation.mutate({
															kind: "update-rule",
															profileId: profile().id,
															ruleId,
															input,
														})
													}
													profile={profile()}
												/>
											</ProfileSection>
											<ProfileSection
												wide
												description={t("sync.showsWhereEveryItemLibrary")}
												title={t("sync.simulateProjection")}
											>
												<ProjectionSimulator profile={profile()} />
											</ProfileSection>
										</div>
									</div>
								</div>
							</div>
						)}
					</Match>
				</Switch>
				<div class="page-gutter">
					<RecentPreviews
						error={previewsQuery.error?.message ?? null}
						loading={previewsQuery.isLoading}
						onRetry={() => void previewsQuery.refetch()}
						previews={previews()}
					/>
				</div>
			</div>
			<Dialog
				onClose={() => setCreatingProfile(false)}
				open={creatingProfile()}
				title={t("sync.newProfile")}
			>
				<CreateProfileForm
					busy={busy()}
					onCreate={(input) => {
						// Outside the mutation's transaction, which holds its writes until
						// every refetch it triggers has landed.
						syncMutation.mutate({ kind: "create-profile", input }).then(
							({ profile }) => {
								setCreatingProfile(false);
								selectProfile(profile.id);
							},
							() => undefined,
						);
					}}
				/>
			</Dialog>
		</Page>
	);
}

function isEnabledManual(profile: SyncProfileDetailView): boolean {
	return profile.enabled && profile.mode === SyncProfileMode.Manual;
}

function ProfileSection(props: {
	title: string;
	description?: string;
	/** Takes the full row where the profile's sections share one. */
	wide?: boolean;
	children?: JSX.Element;
}) {
	return (
		<section
			class="surface panel-padding"
			data-wide={props.wide ? "" : undefined}
		>
			<h3 class="section-title">{props.title}</h3>
			<Show when={props.description}>
				<p class="caption">{props.description}</p>
			</Show>
			<div class="mt-4">{props.children}</div>
		</section>
	);
}

function CreateProfileForm(props: {
	busy: boolean;
	onCreate: (input: AppCoreCreateSyncProfileInput) => void;
}) {
	const { t } = useI18n();
	const [name, setName] = createSignal("");
	const [direction, setDirection] = createSignal<SyncDirection>(
		SyncDirection.Bidirectional,
	);
	const [mode, setMode] = createSignal<SyncProfileMode>(SyncProfileMode.Manual);
	const [interval, setInterval] = createSignal(
		String(ScheduleIntervalMinutes.Default),
	);
	const scheduled = () => mode() === SyncProfileMode.Scheduled;
	const intervalInvalid = createMemo(
		() => scheduled() && parseInterval(interval()) === null,
	);

	return (
		<form
			class="form-stack"
			onSubmit={(event) => {
				event.preventDefault();
				const trimmed = name().trim();
				if (trimmed && !intervalInvalid()) {
					props.onCreate({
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
					autofocus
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
			<button
				class="btn btn-primary btn-sm"
				disabled={props.busy || name().trim() === "" || intervalInvalid()}
				type="submit"
			>
				{t("sync.createProfile")}
			</button>
		</form>
	);
}

function upsertSyncProfile(
	current: SyncProfileDetailView[],
	nextProfile: SyncProfileDetailView,
) {
	const byId = new Map(current.map((profile) => [profile.id, profile]));
	byId.set(nextProfile.id, nextProfile);
	return Array.from(byId.values()).sort((left, right) =>
		left.name.localeCompare(right.name),
	);
}

function buildMutationMessage(
	kind:
		| "create-profile"
		| "update-profile"
		| "create-target"
		| "delete-target"
		| "create-rule"
		| "update-rule"
		| "delete-rule",
	profile: SyncProfileDetailView,
	t: Translate,
) {
	switch (kind) {
		case "create-profile":
			return t("sync.createdSyncProfileName", { name: profile.name });
		case "update-profile":
			return t("sync.updatedSyncProfileName", { name: profile.name });
		case "create-target":
			return t("sync.updatedTargetSelectorsForName", { name: profile.name });
		case "delete-target":
			return t("sync.removedATargetFromName", { name: profile.name });
		case "create-rule":
			return t("sync.addedARuleToName", { name: profile.name });
		case "update-rule":
			return t("sync.updatedARuleOnName", { name: profile.name });
		case "delete-rule":
			return t("sync.deletedARuleFromName", { name: profile.name });
	}
}
