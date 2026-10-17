import type {
	AppCoreCreateSyncProfileInput,
	AppCoreCreateSyncProfileRuleInput,
	AppCoreCreateSyncProfileTargetInput,
	AppCoreSyncProfileDetailView,
	AppCoreUpdateSyncProfileInput,
	AppCoreUpdateSyncProfileRuleInput,
} from "@ethaxon/amagi-app-core/infra/dashboard-client";
import {
	AppCoreConflictPolicy,
	AppCoreDefaultDirection,
	AppCoreRuleAction,
	AppCoreRuleMatcherType,
	AppCoreSyncProfileMode,
	dashboardSyncProfilesQueryKey,
	useAppCoreDashboardClient,
} from "@ethaxon/amagi-app-core/infra/dashboard-client";
import { useOptionalAppCoreManualSyncClient } from "@ethaxon/amagi-app-core/infra/manual-sync";
import {
	useAppCoreApiBaseUrl,
	useAppCoreSelectedAuthSource,
} from "@ethaxon/amagi-app-core/infra/settings";
import { ArrowRight, Plus, RefreshCw, Save, Trash2 } from "@lucide/solid";
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/solid-router";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { z } from "zod";

export const Route = createFileRoute("/_app/sync")({
	validateSearch: z.object({
		profileId: z.string().optional(),
	}),
	component: SyncRoute,
});

function SyncRoute() {
	const navigate = useNavigate({ from: "/sync" });
	const queryClient = useQueryClient();
	const client = useAppCoreDashboardClient();
	const manualSyncClient = useOptionalAppCoreManualSyncClient();
	const apiBaseUrl = useAppCoreApiBaseUrl();
	const selectedAuthSource = useAppCoreSelectedAuthSource();
	const search = Route.useSearch();

	const [statusMessage, setStatusMessage] = createSignal<string | null>(null);
	const [actionError, setActionError] = createSignal<string | null>(null);
	const [createProfileName, setCreateProfileName] = createSignal(
		"Default manual profile",
	);
	const [createProfileDirection, setCreateProfileDirection] = createSignal<
		AppCoreCreateSyncProfileInput["defaultDirection"]
	>(AppCoreDefaultDirection.Bidirectional);
	const [profileDraft, setProfileDraft] = createSignal<SyncProfileDraft>(
		defaultSyncProfileDraft(),
	);
	const [targetDraft, setTargetDraft] =
		createSignal<AppCoreCreateSyncProfileTargetInput>({});
	const [createRuleDraft, setCreateRuleDraft] = createSignal<SyncRuleDraft>({
		ruleOrder: 100,
		action: AppCoreRuleAction.Include,
		matcherType: AppCoreRuleMatcherType.FolderPath,
		matcherValue: "",
	});
	const [ruleDrafts, setRuleDrafts] = createSignal<
		Record<string, SyncRuleDraft>
	>({});

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
	const profilesKey = createMemo(() =>
		dashboardSyncProfilesQueryKey(connectionOptions()),
	);
	const manualSyncKey = createMemo(
		() =>
			[
				"app-core",
				"manual-sync",
				connectionOptions().apiBaseUrl,
				connectionOptions().selectedAuthSource ?? "none",
			] as const,
	);

	const manualSyncQuery = useQuery(() => ({
		queryKey: manualSyncKey(),
		queryFn: async () => {
			if (!manualSyncClient) {
				throw new Error("manual sync client is unavailable");
			}
			return manualSyncClient.readState();
		},
		enabled: manualSyncClient !== null,
	}));

	const profilesQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: profilesKey(),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("dashboard client is unavailable");
				}
				return activeClient.listSyncProfiles();
			},
			enabled: activeClient !== null,
		};
	});

	const manualSyncData = createMemo(() =>
		manualSyncQuery.isSuccess ? manualSyncQuery.data : undefined,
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

	createEffect(
		() => ({
			requested: search().profileId,
			nextProfileId: selectedProfileId() ?? undefined,
		}),
		({ requested, nextProfileId }) => {
			if (requested !== nextProfileId) {
				void navigate({
					replace: true,
					search: (current) => ({
						...current,
						profileId: nextProfileId,
					}),
				});
			}
		},
	);

	createEffect(
		() => selectedProfile(),
		(profile) => {
			setProfileDraft(syncProfileToDraft(profile));
			setRuleDrafts(
				Object.fromEntries(
					(profile?.rules ?? []).map((rule) => [
						rule.id,
						{
							ruleOrder: rule.ruleOrder,
							action: rule.action,
							matcherType: rule.matcherType,
							matcherValue: rule.matcherValue,
						},
					]),
				),
			);
		},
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
				throw new Error("dashboard client is unavailable");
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
		onSuccess: async ({ kind, profile }) => {
			queryClient.setQueryData<AppCoreSyncProfileDetailView[]>(
				profilesKey(),
				(current = []) => upsertSyncProfile(current, profile),
			);
			setActionError(null);
			setStatusMessage(buildMutationMessage(kind, profile));
			if (kind === "create-profile") {
				setCreateProfileName("Default manual profile");
				await navigate({
					replace: true,
					search: (current) => ({
						...current,
						profileId: profile.id,
					}),
				});
			}
			if (kind === "create-target") {
				setTargetDraft({});
			}
			if (kind === "create-rule") {
				setCreateRuleDraft({
					ruleOrder: nextCreateRuleOrder(profile),
					action: AppCoreRuleAction.Include,
					matcherType: AppCoreRuleMatcherType.FolderPath,
					matcherValue: "",
				});
			}
		},
		onError: (error) => {
			setActionError(error instanceof Error ? error.message : String(error));
		},
	}));

	const manualSyncMutation = useMutation(() => ({
		mutationFn: async (action: "preview" | "apply") => {
			if (!manualSyncClient) {
				throw new Error("manual sync client is unavailable");
			}
			return action === "preview"
				? manualSyncClient.runPreview()
				: manualSyncClient.runApply();
		},
		onSuccess: (state) => {
			queryClient.setQueryData(manualSyncKey(), state);
			setActionError(null);
		},
		onError: (error) => {
			setActionError(error instanceof Error ? error.message : String(error));
		},
	}));

	const isBusy = () =>
		syncMutation.isPending ||
		manualSyncMutation.isPending ||
		profilesQuery.isFetching ||
		manualSyncQuery.isFetching;

	return (
		<div class="space-y-6">
			<div class="space-y-2">
				<p class="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Sync
				</p>
				<h1 class="font-heading font-semibold text-3xl tracking-tight">
					Shared sync control center
				</h1>
				<p class="max-w-3xl text-base-content/70">
					Sync profile policy now lives in app-core instead of a host-owned
					page. Libraries stay separate, but profile CRUD, targets, and rules
					are all route-driven from this shared shell.
				</p>
			</div>
			<Show when={statusMessage()}>
				{(message) => (
					<div class="alert alert-info alert-soft text-sm">
						<span>{message()}</span>
					</div>
				)}
			</Show>
			<Show when={actionError() || profilesQuery.error}>
				<div class="alert alert-error alert-soft text-sm">
					<span>
						{actionError() ??
							profilesQuery.error?.message ??
							manualSyncQuery.error?.message ??
							"The sync profile data client failed."}
					</span>
				</div>
			</Show>
			<Show when={manualSyncClient}>
				<div class="card border border-base-300 bg-base-100 shadow-xs">
					<div class="card-body gap-4">
						<div class="flex flex-wrap items-start justify-between gap-3">
							<div class="space-y-1">
								<h2 class="card-title text-lg">Manual sync</h2>
								<p class="text-base-content/70 text-xs">
									Hosts with a native adapter can inject preview and apply
									actions directly into this shared route.
								</p>
							</div>
							<div class="flex flex-wrap gap-2">
								<button
									class="btn btn-outline btn-sm"
									disabled={isBusy()}
									onClick={() => {
										setStatusMessage(null);
										manualSyncMutation.mutate("preview");
									}}
									type="button"
								>
									Preview
								</button>
								<button
									class="btn btn-primary btn-sm"
									disabled={isBusy() || !manualSyncData()?.previewSummary}
									onClick={() => {
										setStatusMessage(null);
										manualSyncMutation.mutate("apply");
									}}
									type="button"
								>
									Apply
								</button>
							</div>
						</div>
						<p class="rounded-box border border-base-300 bg-base-200/60 px-4 py-3 text-base-content/75 text-sm">
							{manualSyncData()?.message ??
								"Load the current manual sync state from the host adapter."}
						</p>
						<div class="stats stats-vertical w-full border border-base-300 bg-base-100 md:stats-horizontal">
							<div class="stat">
								<div class="stat-title text-xs uppercase">Status</div>
								<div class="stat-value font-semibold text-base">
									{manualSyncData()?.status ?? "idle"}
								</div>
							</div>
							<div class="stat">
								<div class="stat-title text-xs uppercase">Server to local</div>
								<div class="stat-value font-semibold text-base">
									{manualSyncData()?.previewSummary?.serverToLocal ?? 0}
								</div>
							</div>
							<div class="stat">
								<div class="stat-title text-xs uppercase">
									Accepted local changes
								</div>
								<div class="stat-value font-semibold text-base">
									{manualSyncData()?.previewSummary?.localToServerAccepted ?? 0}
								</div>
							</div>
							<div class="stat">
								<div class="stat-title text-xs uppercase">Conflicts</div>
								<div class="stat-value font-semibold text-base">
									{manualSyncData()?.previewSummary?.conflicts ?? 0}
								</div>
							</div>
						</div>
					</div>
				</div>
			</Show>
			<div class="grid gap-6 xl:grid-cols-[18rem_minmax(0,1fr)]">
				<div class="card border border-base-300 bg-base-100 shadow-xs">
					<div class="card-body gap-4">
						<div class="flex items-center justify-between gap-3">
							<div class="space-y-1">
								<h2 class="card-title text-lg">Profiles</h2>
								<p class="text-base-content/70 text-xs">
									Load, select, and create manual sync profiles.
								</p>
							</div>
							<button
								class="btn btn-outline btn-sm"
								onClick={() => {
									setStatusMessage(null);
									setActionError(null);
									void profilesQuery.refetch();
								}}
								type="button"
							>
								<RefreshCw class="size-4" />
								Refresh
							</button>
						</div>
						<div class="space-y-2">
							<Show
								fallback={
									<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
										No sync profile exists yet.
									</p>
								}
								when={profiles().length > 0}
							>
								<For each={profiles()}>
									{(profile) => (
										<button
											class={[
												"btn h-auto w-full justify-start px-3 py-2 text-left font-normal",
												profile.id === selectedProfileId()
													? "btn-secondary"
													: "btn-ghost",
											]}
											onClick={() => {
												void navigate({
													replace: true,
													search: (current) => ({
														...current,
														profileId: profile.id,
													}),
												});
											}}
											type="button"
										>
											<span class="flex min-w-0 flex-1 flex-col">
												<span class="truncate font-medium">{profile.name}</span>
												<span class="text-xs opacity-70">
													{profile.enabled ? "enabled" : "disabled"} ·{" "}
													{profile.rules.length} rule(s)
												</span>
											</span>
										</button>
									)}
								</For>
							</Show>
						</div>
						<div class="divider my-0" />
						<form
							class="space-y-3"
							onSubmit={(event) => {
								event.preventDefault();
								const name = createProfileName().trim();
								if (!name) {
									return;
								}
								setStatusMessage(null);
								syncMutation.mutate({
									kind: "create-profile",
									input: {
										name,
										mode: AppCoreSyncProfileMode.Manual,
										defaultDirection: createProfileDirection(),
										conflictPolicy: AppCoreConflictPolicy.Manual,
									},
								});
							}}
						>
							<fieldset class="fieldset gap-3">
								<div class="space-y-1">
									<label
										class="label font-medium text-xs"
										for="sync-create-profile-name"
									>
										New profile
									</label>
									<input
										class="input input-bordered w-full"
										id="sync-create-profile-name"
										onChange={(event) =>
											setCreateProfileName(event.currentTarget.value)
										}
										onInput={(event) =>
											setCreateProfileName(event.currentTarget.value)
										}
										type="text"
										value={createProfileName()}
									/>
								</div>
								<div class="space-y-1">
									<label
										class="label font-medium text-xs"
										for="sync-create-profile-direction"
									>
										Default direction
									</label>
									<select
										class="select select-bordered w-full"
										id="sync-create-profile-direction"
										onChange={(event) =>
											setCreateProfileDirection(
												event.currentTarget
													.value as AppCoreCreateSyncProfileInput["defaultDirection"],
											)
										}
										value={createProfileDirection()}
									>
										<For each={Object.values(AppCoreDefaultDirection)}>
											{(value) => <option value={value}>{value}</option>}
										</For>
									</select>
								</div>
							</fieldset>
							<button
								class="btn btn-primary btn-sm"
								disabled={isBusy() || createProfileName().trim().length === 0}
								type="submit"
							>
								<Plus class="size-4" />
								Create profile
							</button>
						</form>
					</div>
				</div>
				<div class="space-y-6">
					<div class="card border border-base-300 bg-base-100 shadow-xs">
						<div class="card-body gap-4">
							<div class="space-y-1">
								<h2 class="card-title text-lg">Profile settings</h2>
								<p class="text-base-content/70 text-xs">
									Update the selected profile, then manage its targets and rules
									below.
								</p>
							</div>
							<Show
								fallback={
									<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
										Create or select a profile to edit it.
									</p>
								}
								when={selectedProfile()}
							>
								{(profile) => (
									<form
										class="space-y-4"
										onSubmit={(event) => {
											event.preventDefault();
											setStatusMessage(null);
											const draft = profileDraft();
											syncMutation.mutate({
												kind: "update-profile",
												profileId: profile().id,
												input: {
													name: draft.name.trim() || profile().name,
													enabled: draft.enabled,
													defaultDirection: draft.defaultDirection,
													conflictPolicy: draft.conflictPolicy,
												},
											});
										}}
									>
										<fieldset class="fieldset gap-4">
											<div class="space-y-1">
												<label
													class="label font-medium text-xs"
													for="sync-profile-name"
												>
													Name
												</label>
												<input
													class="input input-bordered w-full"
													id="sync-profile-name"
													onChange={(event) =>
														setProfileDraft((current) => ({
															...current,
															name: event.currentTarget.value,
														}))
													}
													onInput={(event) =>
														setProfileDraft((current) => ({
															...current,
															name: event.currentTarget.value,
														}))
													}
													type="text"
													value={profileDraft().name}
												/>
											</div>
											<div class="grid gap-4 md:grid-cols-3">
												<div class="space-y-1">
													<label
														class="label font-medium text-xs"
														for="sync-profile-enabled"
													>
														Enabled
													</label>
													<select
														class="select select-bordered w-full"
														id="sync-profile-enabled"
														onChange={(event) =>
															setProfileDraft((current) => ({
																...current,
																enabled:
																	event.currentTarget.value === "enabled",
															}))
														}
														value={
															profileDraft().enabled ? "enabled" : "disabled"
														}
													>
														<option value="enabled">enabled</option>
														<option value="disabled">disabled</option>
													</select>
												</div>
												<div class="space-y-1">
													<label
														class="label font-medium text-xs"
														for="sync-profile-direction"
													>
														Default direction
													</label>
													<select
														class="select select-bordered w-full"
														id="sync-profile-direction"
														onChange={(event) =>
															setProfileDraft((current) => ({
																...current,
																defaultDirection: event.currentTarget
																	.value as SyncProfileDraft["defaultDirection"],
															}))
														}
														value={profileDraft().defaultDirection}
													>
														<For each={Object.values(AppCoreDefaultDirection)}>
															{(value) => (
																<option value={value}>{value}</option>
															)}
														</For>
													</select>
												</div>
												<div class="space-y-1">
													<label
														class="label font-medium text-xs"
														for="sync-profile-conflict-policy"
													>
														Conflict policy
													</label>
													<select
														class="select select-bordered w-full"
														id="sync-profile-conflict-policy"
														onChange={(event) =>
															setProfileDraft((current) => ({
																...current,
																conflictPolicy: event.currentTarget
																	.value as SyncProfileDraft["conflictPolicy"],
															}))
														}
														value={profileDraft().conflictPolicy}
													>
														<For each={Object.values(AppCoreConflictPolicy)}>
															{(value) => (
																<option value={value}>{value}</option>
															)}
														</For>
													</select>
												</div>
											</div>
										</fieldset>
										<button
											class="btn btn-primary btn-sm"
											disabled={isBusy()}
											type="submit"
										>
											<Save class="size-4" />
											Save profile
										</button>
									</form>
								)}
							</Show>
						</div>
					</div>
					<div class="card border border-base-300 bg-base-100 shadow-xs">
						<div class="card-body gap-4">
							<div class="space-y-1">
								<h2 class="card-title text-lg">Targets</h2>
								<p class="text-base-content/70 text-xs">
									Add a target selector to scope where this profile applies.
								</p>
							</div>
							<Show
								fallback={
									<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
										Select a profile before editing targets.
									</p>
								}
								when={selectedProfile()}
							>
								{(profile) => (
									<>
										<div class="space-y-2">
											<Show
												fallback={
													<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
														No target is attached to this profile yet.
													</p>
												}
												when={profile().targets.length > 0}
											>
												<For each={profile().targets}>
													{(target) => (
														<div class="flex flex-wrap items-center justify-between gap-3 rounded-box border border-base-300 px-4 py-3">
															<div class="min-w-0 flex-1 space-y-1 text-sm">
																<p class="font-medium">
																	{target.platform ?? "any platform"}
																</p>
																<p class="text-base-content/70">
																	{[
																		target.deviceType,
																		target.deviceId,
																		target.browserFamily,
																		target.browserClientId,
																	]
																		.filter(Boolean)
																		.join(" · ") ||
																		"Applies broadly until narrowed."}
																</p>
															</div>
															<button
																class="btn btn-outline btn-sm"
																disabled={isBusy()}
																onClick={() => {
																	setStatusMessage(null);
																	syncMutation.mutate({
																		kind: "delete-target",
																		profileId: profile().id,
																		targetId: target.id,
																	});
																}}
																type="button"
															>
																<Trash2 class="size-4" />
																Delete
															</button>
														</div>
													)}
												</For>
											</Show>
										</div>
										<div class="divider my-0" />
										<form
											class="grid gap-4 md:grid-cols-2"
											onSubmit={(event) => {
												event.preventDefault();
												setStatusMessage(null);
												syncMutation.mutate({
													kind: "create-target",
													profileId: profile().id,
													input: normalizeTargetDraft(targetDraft()),
												});
											}}
										>
											<TargetField
												id="sync-target-platform"
												label="Platform"
												onChange={(value) =>
													setTargetDraft((current) => ({
														...current,
														platform: value,
													}))
												}
												value={targetDraft().platform ?? ""}
											/>
											<TargetField
												id="sync-target-device-type"
												label="Device type"
												onChange={(value) =>
													setTargetDraft((current) => ({
														...current,
														deviceType: value,
													}))
												}
												value={targetDraft().deviceType ?? ""}
											/>
											<TargetField
												id="sync-target-device-id"
												label="Device ID"
												onChange={(value) =>
													setTargetDraft((current) => ({
														...current,
														deviceId: value,
													}))
												}
												value={targetDraft().deviceId ?? ""}
											/>
											<TargetField
												id="sync-target-browser-family"
												label="Browser family"
												onChange={(value) =>
													setTargetDraft((current) => ({
														...current,
														browserFamily: value,
													}))
												}
												value={targetDraft().browserFamily ?? ""}
											/>
											<div class="md:col-span-2">
												<TargetField
													id="sync-target-browser-client-id"
													label="Browser client ID"
													onChange={(value) =>
														setTargetDraft((current) => ({
															...current,
															browserClientId: value,
														}))
													}
													value={targetDraft().browserClientId ?? ""}
												/>
											</div>
											<div class="md:col-span-2">
												<button
													class="btn btn-primary btn-sm"
													disabled={isBusy()}
													type="submit"
												>
													<Plus class="size-4" />
													Add target
												</button>
											</div>
										</form>
									</>
								)}
							</Show>
						</div>
					</div>
					<div class="card border border-base-300 bg-base-100 shadow-xs">
						<div class="card-body gap-4">
							<div class="space-y-1">
								<h2 class="card-title text-lg">Rules</h2>
								<p class="text-base-content/70 text-xs">
									Define include, exclude, and readonly policy in explicit
									order.
								</p>
							</div>
							<Show
								fallback={
									<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
										Select a profile before editing rules.
									</p>
								}
								when={selectedProfile()}
							>
								{(profile) => (
									<>
										<div class="space-y-3">
											<Show
												fallback={
													<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
														No rule exists yet. Add one below.
													</p>
												}
												when={profile().rules.length > 0}
											>
												<For each={profile().rules}>
													{(rule) => {
														const draft = createMemo(
															() =>
																ruleDrafts()[rule.id] ?? syncRuleToDraft(rule),
														);
														return (
															<div class="space-y-3 rounded-box border border-base-300 p-4">
																<div class="grid gap-4 md:grid-cols-4">
																	<RuleOrderField
																		onChange={(value) =>
																			setRuleDrafts((current) => ({
																				...current,
																				[rule.id]: {
																					...draft(),
																					ruleOrder: value,
																				},
																			}))
																		}
																		value={draft().ruleOrder}
																	/>
																	<RuleActionField
																		onChange={(value) =>
																			setRuleDrafts((current) => ({
																				...current,
																				[rule.id]: {
																					...draft(),
																					action: value,
																				},
																			}))
																		}
																		value={draft().action}
																	/>
																	<RuleMatcherField
																		onChange={(value) =>
																			setRuleDrafts((current) => ({
																				...current,
																				[rule.id]: {
																					...draft(),
																					matcherType: value,
																				},
																			}))
																		}
																		value={draft().matcherType}
																	/>
																	<div class="space-y-1">
																		<label
																			class="label font-medium text-xs"
																			for={`sync-rule-value-${rule.id}`}
																		>
																			Matcher value
																		</label>
																		<input
																			class="input input-bordered w-full"
																			id={`sync-rule-value-${rule.id}`}
																			onChange={(event) =>
																				setRuleDrafts((current) => ({
																					...current,
																					[rule.id]: {
																						...draft(),
																						matcherValue:
																							event.currentTarget.value,
																					},
																				}))
																			}
																			onInput={(event) =>
																				setRuleDrafts((current) => ({
																					...current,
																					[rule.id]: {
																						...draft(),
																						matcherValue:
																							event.currentTarget.value,
																					},
																				}))
																			}
																			type="text"
																			value={draft().matcherValue}
																		/>
																	</div>
																</div>
																<div class="flex flex-wrap gap-3">
																	<button
																		class="btn btn-primary btn-sm"
																		disabled={isBusy()}
																		onClick={() => {
																			setStatusMessage(null);
																			const currentDraft = draft();
																			syncMutation.mutate({
																				kind: "update-rule",
																				profileId: profile().id,
																				ruleId: rule.id,
																				input: {
																					ruleOrder: currentDraft.ruleOrder,
																					action: currentDraft.action,
																					matcherType: currentDraft.matcherType,
																					matcherValue:
																						currentDraft.matcherValue,
																					options: rule.options,
																				},
																			});
																		}}
																		type="button"
																	>
																		<Save class="size-4" />
																		Save rule
																	</button>
																	<button
																		class="btn btn-outline btn-sm"
																		disabled={isBusy()}
																		onClick={() => {
																			setStatusMessage(null);
																			syncMutation.mutate({
																				kind: "delete-rule",
																				profileId: profile().id,
																				ruleId: rule.id,
																			});
																		}}
																		type="button"
																	>
																		<Trash2 class="size-4" />
																		Delete rule
																	</button>
																</div>
															</div>
														);
													}}
												</For>
											</Show>
										</div>
										<div class="divider my-0" />
										<form
											class="space-y-4"
											onSubmit={(event) => {
												event.preventDefault();
												const draft = createRuleDraft();
												if (draft.matcherValue.trim().length === 0) {
													return;
												}
												setStatusMessage(null);
												syncMutation.mutate({
													kind: "create-rule",
													profileId: profile().id,
													input: {
														ruleOrder: draft.ruleOrder,
														action: draft.action,
														matcherType: draft.matcherType,
														matcherValue: draft.matcherValue.trim(),
														options: {},
													},
												});
											}}
										>
											<div class="grid gap-4 md:grid-cols-4">
												<RuleOrderField
													onChange={(value) =>
														setCreateRuleDraft((current) => ({
															...current,
															ruleOrder: value,
														}))
													}
													value={createRuleDraft().ruleOrder}
												/>
												<RuleActionField
													onChange={(value) =>
														setCreateRuleDraft((current) => ({
															...current,
															action: value,
														}))
													}
													value={createRuleDraft().action}
												/>
												<RuleMatcherField
													onChange={(value) =>
														setCreateRuleDraft((current) => ({
															...current,
															matcherType: value,
														}))
													}
													value={createRuleDraft().matcherType}
												/>
												<div class="space-y-1">
													<label
														class="label font-medium text-xs"
														for="sync-create-rule-value"
													>
														Matcher value
													</label>
													<input
														class="input input-bordered w-full"
														id="sync-create-rule-value"
														onChange={(event) =>
															setCreateRuleDraft((current) => ({
																...current,
																matcherValue: event.currentTarget.value,
															}))
														}
														onInput={(event) =>
															setCreateRuleDraft((current) => ({
																...current,
																matcherValue: event.currentTarget.value,
															}))
														}
														type="text"
														value={createRuleDraft().matcherValue}
													/>
												</div>
											</div>
											<button
												class="btn btn-primary btn-sm"
												disabled={
													isBusy() ||
													createRuleDraft().matcherValue.trim().length === 0
												}
												type="submit"
											>
												<Plus class="size-4" />
												Add rule
											</button>
										</form>
									</>
								)}
							</Show>
						</div>
					</div>
					<div class="card border border-base-300 bg-base-100/80 shadow-xs">
						<div class="card-body gap-4">
							<div class="space-y-1">
								<h2 class="card-title text-lg">Library prerequisite</h2>
								<p class="text-base-content/70 text-xs">
									Manual sync still depends on a normal library existing in the
									cloud.
								</p>
							</div>
							<div class="card-actions">
								<Link class="btn btn-outline btn-sm" to="/libraries">
									Open libraries
									<ArrowRight class="size-4" />
								</Link>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}

interface SyncProfileDraft {
	name: string;
	enabled: boolean;
	defaultDirection: AppCoreSyncProfileDetailView["defaultDirection"];
	conflictPolicy: AppCoreSyncProfileDetailView["conflictPolicy"];
}

interface SyncRuleDraft {
	ruleOrder: number;
	action: AppCoreCreateSyncProfileRuleInput["action"];
	matcherType: AppCoreCreateSyncProfileRuleInput["matcherType"];
	matcherValue: string;
}

function defaultSyncProfileDraft(): SyncProfileDraft {
	return {
		name: "",
		enabled: true,
		defaultDirection: AppCoreDefaultDirection.Bidirectional,
		conflictPolicy: AppCoreConflictPolicy.Manual,
	};
}

function syncProfileToDraft(
	profile: AppCoreSyncProfileDetailView | null,
): SyncProfileDraft {
	if (!profile) {
		return defaultSyncProfileDraft();
	}
	return {
		name: profile.name,
		enabled: profile.enabled,
		defaultDirection: profile.defaultDirection,
		conflictPolicy: profile.conflictPolicy,
	};
}

function syncRuleToDraft(
	rule: AppCoreSyncProfileDetailView["rules"][number],
): SyncRuleDraft {
	return {
		ruleOrder: rule.ruleOrder,
		action: rule.action,
		matcherType: rule.matcherType,
		matcherValue: rule.matcherValue,
	};
}

function upsertSyncProfile(
	current: AppCoreSyncProfileDetailView[],
	nextProfile: AppCoreSyncProfileDetailView,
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
	profile: AppCoreSyncProfileDetailView,
) {
	switch (kind) {
		case "create-profile":
			return `Created sync profile ${profile.name}.`;
		case "update-profile":
			return `Updated sync profile ${profile.name}.`;
		case "create-target":
			return `Updated target selectors for ${profile.name}.`;
		case "delete-target":
			return `Removed a target from ${profile.name}.`;
		case "create-rule":
			return `Added a rule to ${profile.name}.`;
		case "update-rule":
			return `Updated a rule on ${profile.name}.`;
		case "delete-rule":
			return `Deleted a rule from ${profile.name}.`;
	}
}

function nextCreateRuleOrder(profile: AppCoreSyncProfileDetailView) {
	return Math.max(100, ...profile.rules.map((rule) => rule.ruleOrder + 100));
}

function normalizeTargetDraft(draft: AppCoreCreateSyncProfileTargetInput) {
	return {
		platform: normalizeOptionalText(draft.platform),
		deviceType: normalizeOptionalText(draft.deviceType),
		deviceId: normalizeOptionalText(draft.deviceId),
		browserFamily: normalizeOptionalText(draft.browserFamily),
		browserClientId: normalizeOptionalText(draft.browserClientId),
	};
}

function normalizeOptionalText(value: string | undefined) {
	const trimmed = value?.trim();
	return trimmed ? trimmed : undefined;
}

function TargetField(props: {
	id: string;
	label: string;
	value: string;
	onChange: (value: string) => void;
}) {
	return (
		<div class="space-y-1">
			<label class="label font-medium text-xs" for={props.id}>
				{props.label}
			</label>
			<input
				class="input input-bordered w-full"
				id={props.id}
				onChange={(event) => props.onChange(event.currentTarget.value)}
				onInput={(event) => props.onChange(event.currentTarget.value)}
				type="text"
				value={props.value}
			/>
		</div>
	);
}

function RuleOrderField(props: {
	value: number;
	onChange: (value: number) => void;
}) {
	return (
		<div class="space-y-1">
			<span class="label font-medium text-xs">Rule order</span>
			<input
				class="input input-bordered w-full"
				onChange={(event) =>
					props.onChange(Number(event.currentTarget.value) || 0)
				}
				onInput={(event) =>
					props.onChange(Number(event.currentTarget.value) || 0)
				}
				type="number"
				value={String(props.value)}
			/>
		</div>
	);
}

function RuleActionField(props: {
	value: SyncRuleDraft["action"];
	onChange: (value: SyncRuleDraft["action"]) => void;
}) {
	return (
		<div class="space-y-1">
			<span class="label font-medium text-xs">Action</span>
			<select
				class="select select-bordered w-full"
				onChange={(event) =>
					props.onChange(event.currentTarget.value as SyncRuleDraft["action"])
				}
				value={props.value}
			>
				<For each={Object.values(AppCoreRuleAction)}>
					{(value) => <option value={value}>{value}</option>}
				</For>
			</select>
		</div>
	);
}

function RuleMatcherField(props: {
	value: SyncRuleDraft["matcherType"];
	onChange: (value: SyncRuleDraft["matcherType"]) => void;
}) {
	return (
		<div class="space-y-1">
			<span class="label font-medium text-xs">Matcher type</span>
			<select
				class="select select-bordered w-full"
				onChange={(event) =>
					props.onChange(
						event.currentTarget.value as SyncRuleDraft["matcherType"],
					)
				}
				value={props.value}
			>
				<For each={Object.values(AppCoreRuleMatcherType)}>
					{(value) => <option value={value}>{value}</option>}
				</For>
			</select>
		</div>
	);
}
