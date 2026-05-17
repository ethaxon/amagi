import { Button } from "@ethaxon/amagi-app-core/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@ethaxon/amagi-app-core/components/ui/card";
import {
	Field,
	FieldContent,
	FieldLabel,
	FieldSet,
} from "@ethaxon/amagi-app-core/components/ui/field";
import { Input } from "@ethaxon/amagi-app-core/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@ethaxon/amagi-app-core/components/ui/select";
import { Separator } from "@ethaxon/amagi-app-core/components/ui/separator";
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
import { useAppCoreClientRuntimeSnapshot } from "@ethaxon/amagi-app-core/infra/runtime";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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
	const snapshot = useAppCoreClientRuntimeSnapshot();
	const search = Route.useSearch();
	const [statusMessage, setStatusMessage] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [createProfileName, setCreateProfileName] = useState(
		"Default manual profile",
	);
	const [createProfileDirection, setCreateProfileDirection] = useState<
		AppCoreCreateSyncProfileInput["defaultDirection"]
	>(AppCoreDefaultDirection.Bidirectional);
	const [profileDraft, setProfileDraft] = useState<SyncProfileDraft>(
		defaultSyncProfileDraft(),
	);
	const [targetDraft, setTargetDraft] =
		useState<AppCoreCreateSyncProfileTargetInput>({});
	const [createRuleDraft, setCreateRuleDraft] = useState<SyncRuleDraft>(() => ({
		ruleOrder: 100,
		action: AppCoreRuleAction.Include,
		matcherType: AppCoreRuleMatcherType.FolderPath,
		matcherValue: "",
	}));
	const [ruleDrafts, setRuleDrafts] = useState<Record<string, SyncRuleDraft>>(
		{},
	);
	const connectionOptions = useMemo(
		() => ({
			apiBaseUrl: snapshot.settings.apiBaseUrl,
			selectedAuthSource: snapshot.currentAuthSelection,
		}),
		[snapshot.currentAuthSelection, snapshot.settings.apiBaseUrl],
	);
	const profilesKey = dashboardSyncProfilesQueryKey(connectionOptions);
	const manualSyncKey = [
		"app-core",
		"manual-sync",
		connectionOptions.apiBaseUrl,
		connectionOptions.selectedAuthSource ?? "none",
	] as const;
	const manualSyncQuery = useQuery({
		queryKey: manualSyncKey,
		queryFn: async () => {
			if (!manualSyncClient) {
				throw new Error("manual sync client is unavailable");
			}
			return manualSyncClient.readState();
		},
		enabled: manualSyncClient !== null,
	});
	const profilesQuery = useQuery({
		queryKey: profilesKey,
		queryFn: async () => {
			if (!client) {
				throw new Error("dashboard client is unavailable");
			}
			return client.listSyncProfiles();
		},
		enabled: client !== null,
	});
	const profiles = profilesQuery.data ?? [];
	const selectedProfileId =
		search.profileId &&
		profiles.some((profile) => profile.id === search.profileId)
			? search.profileId
			: (profiles[0]?.id ?? null);
	const selectedProfile =
		profiles.find((profile) => profile.id === selectedProfileId) ?? null;

	useEffect(() => {
		const nextProfileId = selectedProfileId ?? undefined;
		if (search.profileId !== nextProfileId) {
			void navigate({
				replace: true,
				search: (current) => ({
					...current,
					profileId: nextProfileId,
				}),
			});
		}
	}, [navigate, search.profileId, selectedProfileId]);

	useEffect(() => {
		setProfileDraft(syncProfileToDraft(selectedProfile));
		setRuleDrafts(
			Object.fromEntries(
				(selectedProfile?.rules ?? []).map((rule) => [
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
	}, [selectedProfile]);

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

	const syncMutation = useMutation({
		mutationFn: async (input: SyncMutationInput) => {
			if (!client) {
				throw new Error("dashboard client is unavailable");
			}
			switch (input.kind) {
				case "create-profile":
					return {
						kind: input.kind,
						profile: await client.createSyncProfile(input.input),
					};
				case "update-profile":
					return {
						kind: input.kind,
						profile: await client.updateSyncProfile({
							profileId: input.profileId,
							input: input.input,
						}),
					};
				case "create-target":
					return {
						kind: input.kind,
						profile: await client.createSyncProfileTarget({
							profileId: input.profileId,
							input: input.input,
						}),
					};
				case "delete-target":
					return {
						kind: input.kind,
						profile: await client.deleteSyncProfileTarget({
							profileId: input.profileId,
							targetId: input.targetId,
						}),
					};
				case "create-rule":
					return {
						kind: input.kind,
						profile: await client.createSyncProfileRule({
							profileId: input.profileId,
							input: input.input,
						}),
					};
				case "update-rule":
					return {
						kind: input.kind,
						profile: await client.updateSyncProfileRule({
							profileId: input.profileId,
							ruleId: input.ruleId,
							input: input.input,
						}),
					};
				case "delete-rule":
					return {
						kind: input.kind,
						profile: await client.deleteSyncProfileRule({
							profileId: input.profileId,
							ruleId: input.ruleId,
						}),
					};
			}
		},
		onSuccess: async ({ kind, profile }) => {
			queryClient.setQueryData<AppCoreSyncProfileDetailView[]>(
				profilesKey,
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
	});

	const manualSyncMutation = useMutation({
		mutationFn: async (action: "preview" | "apply") => {
			if (!manualSyncClient) {
				throw new Error("manual sync client is unavailable");
			}
			return action === "preview"
				? manualSyncClient.runPreview()
				: manualSyncClient.runApply();
		},
		onSuccess: (state) => {
			queryClient.setQueryData(manualSyncKey, state);
			setActionError(null);
		},
		onError: (error) => {
			setActionError(error instanceof Error ? error.message : String(error));
		},
	});

	const isBusy =
		syncMutation.isPending ||
		manualSyncMutation.isPending ||
		profilesQuery.isFetching ||
		manualSyncQuery.isFetching;

	return (
		<div className="space-y-6">
			<div className="space-y-2">
				<p className="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Sync
				</p>
				<h1 className="font-heading text-3xl tracking-tight">
					Shared sync control center
				</h1>
				<p className="max-w-3xl text-muted-foreground">
					Sync profile policy now lives in app-core instead of a host-owned
					page. Libraries stay separate, but profile CRUD, targets, and rules
					are all route-driven from this shared shell.
				</p>
			</div>
			{statusMessage ? (
				<p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
					{statusMessage}
				</p>
			) : null}
			{actionError || profilesQuery.error ? (
				<p className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
					{actionError ??
						profilesQuery.error?.message ??
						manualSyncQuery.error?.message ??
						"The sync profile data client failed."}
				</p>
			) : null}
			{manualSyncClient ? (
				<Card>
					<CardHeader>
						<div className="flex flex-wrap items-start justify-between gap-3">
							<div>
								<CardTitle>Manual sync</CardTitle>
								<CardDescription>
									Hosts with a native adapter can inject preview and apply
									actions directly into this shared route.
								</CardDescription>
							</div>
							<div className="flex flex-wrap gap-2">
								<Button
									disabled={isBusy}
									onClick={() => {
										setStatusMessage(null);
										manualSyncMutation.mutate("preview");
									}}
									variant="outline"
								>
									Preview
								</Button>
								<Button
									disabled={isBusy || !manualSyncQuery.data?.previewSummary}
									onClick={() => {
										setStatusMessage(null);
										manualSyncMutation.mutate("apply");
									}}
								>
									Apply
								</Button>
							</div>
						</div>
					</CardHeader>
					<CardContent className="space-y-4">
						<p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
							{manualSyncQuery.data?.message ??
								"Load the current manual sync state from the host adapter."}
						</p>
						<div className="grid gap-4 md:grid-cols-4">
							<div className="rounded-xl border border-border/70 px-4 py-3">
								<p className="text-muted-foreground text-xs uppercase">
									Status
								</p>
								<p className="font-medium">
									{manualSyncQuery.data?.status ?? "idle"}
								</p>
							</div>
							<div className="rounded-xl border border-border/70 px-4 py-3">
								<p className="text-muted-foreground text-xs uppercase">
									Server to local
								</p>
								<p className="font-medium">
									{manualSyncQuery.data?.previewSummary?.serverToLocal ?? 0}
								</p>
							</div>
							<div className="rounded-xl border border-border/70 px-4 py-3">
								<p className="text-muted-foreground text-xs uppercase">
									Accepted local changes
								</p>
								<p className="font-medium">
									{manualSyncQuery.data?.previewSummary
										?.localToServerAccepted ?? 0}
								</p>
							</div>
							<div className="rounded-xl border border-border/70 px-4 py-3">
								<p className="text-muted-foreground text-xs uppercase">
									Conflicts
								</p>
								<p className="font-medium">
									{manualSyncQuery.data?.previewSummary?.conflicts ?? 0}
								</p>
							</div>
						</div>
					</CardContent>
				</Card>
			) : null}
			<div className="grid gap-6 xl:grid-cols-[18rem_minmax(0,1fr)]">
				<Card>
					<CardHeader>
						<div className="flex items-center justify-between gap-3">
							<div>
								<CardTitle>Profiles</CardTitle>
								<CardDescription>
									Load, select, and create manual sync profiles.
								</CardDescription>
							</div>
							<Button
								onClick={() => {
									setStatusMessage(null);
									setActionError(null);
									void profilesQuery.refetch();
								}}
								size="sm"
								variant="outline"
							>
								<RefreshCw className="size-4" />
								Refresh
							</Button>
						</div>
					</CardHeader>
					<CardContent className="space-y-4">
						<div className="space-y-2">
							{profiles.length > 0 ? (
								profiles.map((profile) => (
									<Button
										className="h-auto w-full justify-start px-3 py-2 text-left"
										key={profile.id}
										onClick={() => {
											void navigate({
												replace: true,
												search: (current) => ({
													...current,
													profileId: profile.id,
												}),
											});
										}}
										variant={
											profile.id === selectedProfileId ? "secondary" : "ghost"
										}
									>
										<span className="flex min-w-0 flex-1 flex-col">
											<span className="truncate font-medium">
												{profile.name}
											</span>
											<span className="text-muted-foreground text-xs">
												{profile.enabled ? "enabled" : "disabled"} ·{" "}
												{profile.rules.length} rule(s)
											</span>
										</span>
									</Button>
								))
							) : (
								<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
									No sync profile exists yet.
								</p>
							)}
						</div>
						<Separator />
						<form
							className="space-y-3"
							onSubmit={(event) => {
								event.preventDefault();
								const name = createProfileName.trim();
								if (!name) {
									return;
								}
								setStatusMessage(null);
								syncMutation.mutate({
									kind: "create-profile",
									input: {
										name,
										mode: AppCoreSyncProfileMode.Manual,
										defaultDirection: createProfileDirection,
										conflictPolicy: AppCoreConflictPolicy.Manual,
									},
								});
							}}
						>
							<FieldSet>
								<Field>
									<FieldLabel htmlFor="sync-create-profile-name">
										New profile
									</FieldLabel>
									<FieldContent>
										<Input
											id="sync-create-profile-name"
											value={createProfileName}
											onChange={(event) =>
												setCreateProfileName(event.target.value)
											}
										/>
									</FieldContent>
								</Field>
								<Field>
									<FieldLabel htmlFor="sync-create-profile-direction">
										Default direction
									</FieldLabel>
									<FieldContent>
										<Select
											onValueChange={(value) =>
												setCreateProfileDirection(
													value as AppCoreCreateSyncProfileInput["defaultDirection"],
												)
											}
											value={createProfileDirection}
										>
											<SelectTrigger id="sync-create-profile-direction">
												<SelectValue placeholder="Select a direction" />
											</SelectTrigger>
											<SelectContent>
												{Object.values(AppCoreDefaultDirection).map((value) => (
													<SelectItem key={value} value={value}>
														{value}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
									</FieldContent>
								</Field>
							</FieldSet>
							<Button
								disabled={isBusy || createProfileName.trim().length === 0}
								type="submit"
							>
								<Plus className="size-4" />
								Create profile
							</Button>
						</form>
					</CardContent>
				</Card>
				<div className="space-y-6">
					<Card>
						<CardHeader>
							<CardTitle>Profile settings</CardTitle>
							<CardDescription>
								Update the selected profile, then manage its targets and rules
								below.
							</CardDescription>
						</CardHeader>
						<CardContent>
							{selectedProfile ? (
								<form
									className="space-y-4"
									onSubmit={(event) => {
										event.preventDefault();
										setStatusMessage(null);
										syncMutation.mutate({
											kind: "update-profile",
											profileId: selectedProfile.id,
											input: {
												name: profileDraft.name.trim() || selectedProfile.name,
												enabled: profileDraft.enabled,
												defaultDirection: profileDraft.defaultDirection,
												conflictPolicy: profileDraft.conflictPolicy,
											},
										});
									}}
								>
									<FieldSet>
										<Field>
											<FieldLabel htmlFor="sync-profile-name">Name</FieldLabel>
											<FieldContent>
												<Input
													id="sync-profile-name"
													value={profileDraft.name}
													onChange={(event) =>
														setProfileDraft((current) => ({
															...current,
															name: event.target.value,
														}))
													}
												/>
											</FieldContent>
										</Field>
										<div className="grid gap-4 md:grid-cols-3">
											<Field>
												<FieldLabel htmlFor="sync-profile-enabled">
													Enabled
												</FieldLabel>
												<FieldContent>
													<Select
														onValueChange={(value) =>
															setProfileDraft((current) => ({
																...current,
																enabled: value === "enabled",
															}))
														}
														value={
															profileDraft.enabled ? "enabled" : "disabled"
														}
													>
														<SelectTrigger id="sync-profile-enabled">
															<SelectValue placeholder="Select a state" />
														</SelectTrigger>
														<SelectContent>
															<SelectItem value="enabled">enabled</SelectItem>
															<SelectItem value="disabled">disabled</SelectItem>
														</SelectContent>
													</Select>
												</FieldContent>
											</Field>
											<Field>
												<FieldLabel htmlFor="sync-profile-direction">
													Default direction
												</FieldLabel>
												<FieldContent>
													<Select
														onValueChange={(value) =>
															setProfileDraft((current) => ({
																...current,
																defaultDirection:
																	value as SyncProfileDraft["defaultDirection"],
															}))
														}
														value={profileDraft.defaultDirection}
													>
														<SelectTrigger id="sync-profile-direction">
															<SelectValue placeholder="Select a direction" />
														</SelectTrigger>
														<SelectContent>
															{Object.values(AppCoreDefaultDirection).map(
																(value) => (
																	<SelectItem key={value} value={value}>
																		{value}
																	</SelectItem>
																),
															)}
														</SelectContent>
													</Select>
												</FieldContent>
											</Field>
											<Field>
												<FieldLabel htmlFor="sync-profile-conflict-policy">
													Conflict policy
												</FieldLabel>
												<FieldContent>
													<Select
														onValueChange={(value) =>
															setProfileDraft((current) => ({
																...current,
																conflictPolicy:
																	value as SyncProfileDraft["conflictPolicy"],
															}))
														}
														value={profileDraft.conflictPolicy}
													>
														<SelectTrigger id="sync-profile-conflict-policy">
															<SelectValue placeholder="Select a policy" />
														</SelectTrigger>
														<SelectContent>
															{Object.values(AppCoreConflictPolicy).map(
																(value) => (
																	<SelectItem key={value} value={value}>
																		{value}
																	</SelectItem>
																),
															)}
														</SelectContent>
													</Select>
												</FieldContent>
											</Field>
										</div>
									</FieldSet>
									<Button disabled={isBusy} type="submit">
										<Save className="size-4" />
										Save profile
									</Button>
								</form>
							) : (
								<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
									Create or select a profile to edit it.
								</p>
							)}
						</CardContent>
					</Card>
					<Card>
						<CardHeader>
							<CardTitle>Targets</CardTitle>
							<CardDescription>
								Add a target selector to scope where this profile applies.
							</CardDescription>
						</CardHeader>
						<CardContent className="space-y-4">
							{selectedProfile ? (
								<>
									<div className="space-y-2">
										{selectedProfile.targets.length > 0 ? (
											selectedProfile.targets.map((target) => (
												<div
													className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 px-4 py-3"
													key={target.id}
												>
													<div className="min-w-0 flex-1 space-y-1 text-sm">
														<p className="font-medium">
															{target.platform ?? "any platform"}
														</p>
														<p className="text-muted-foreground">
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
													<Button
														disabled={isBusy}
														onClick={() => {
															setStatusMessage(null);
															syncMutation.mutate({
																kind: "delete-target",
																profileId: selectedProfile.id,
																targetId: target.id,
															});
														}}
														variant="outline"
													>
														<Trash2 className="size-4" />
														Delete
													</Button>
												</div>
											))
										) : (
											<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
												No target is attached to this profile yet.
											</p>
										)}
									</div>
									<Separator />
									<form
										className="grid gap-4 md:grid-cols-2"
										onSubmit={(event) => {
											event.preventDefault();
											setStatusMessage(null);
											syncMutation.mutate({
												kind: "create-target",
												profileId: selectedProfile.id,
												input: normalizeTargetDraft(targetDraft),
											});
										}}
									>
										{renderTargetField(
											"sync-target-platform",
											"Platform",
											targetDraft.platform ?? "",
											(value) =>
												setTargetDraft((current) => ({
													...current,
													platform: value,
												})),
										)}
										{renderTargetField(
											"sync-target-device-type",
											"Device type",
											targetDraft.deviceType ?? "",
											(value) =>
												setTargetDraft((current) => ({
													...current,
													deviceType: value,
												})),
										)}
										{renderTargetField(
											"sync-target-device-id",
											"Device ID",
											targetDraft.deviceId ?? "",
											(value) =>
												setTargetDraft((current) => ({
													...current,
													deviceId: value,
												})),
										)}
										{renderTargetField(
											"sync-target-browser-family",
											"Browser family",
											targetDraft.browserFamily ?? "",
											(value) =>
												setTargetDraft((current) => ({
													...current,
													browserFamily: value,
												})),
										)}
										<div className="md:col-span-2">
											{renderTargetField(
												"sync-target-browser-client-id",
												"Browser client ID",
												targetDraft.browserClientId ?? "",
												(value) =>
													setTargetDraft((current) => ({
														...current,
														browserClientId: value,
													})),
											)}
										</div>
										<div className="md:col-span-2">
											<Button disabled={isBusy} type="submit">
												<Plus className="size-4" />
												Add target
											</Button>
										</div>
									</form>
								</>
							) : (
								<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
									Select a profile before editing targets.
								</p>
							)}
						</CardContent>
					</Card>
					<Card>
						<CardHeader>
							<CardTitle>Rules</CardTitle>
							<CardDescription>
								Define include, exclude, and readonly policy in explicit order.
							</CardDescription>
						</CardHeader>
						<CardContent className="space-y-4">
							{selectedProfile ? (
								<>
									<div className="space-y-3">
										{selectedProfile.rules.length > 0 ? (
											selectedProfile.rules.map((rule) => {
												const draft =
													ruleDrafts[rule.id] ?? syncRuleToDraft(rule);
												return (
													<div
														className="space-y-3 rounded-xl border border-border/70 p-4"
														key={rule.id}
													>
														<div className="grid gap-4 md:grid-cols-4">
															{renderRuleOrderField(draft, (value) =>
																setRuleDrafts((current) => ({
																	...current,
																	[rule.id]: { ...draft, ruleOrder: value },
																})),
															)}
															{renderRuleActionField(draft, (value) =>
																setRuleDrafts((current) => ({
																	...current,
																	[rule.id]: { ...draft, action: value },
																})),
															)}
															{renderRuleMatcherField(draft, (value) =>
																setRuleDrafts((current) => ({
																	...current,
																	[rule.id]: { ...draft, matcherType: value },
																})),
															)}
															<Field>
																<FieldLabel
																	htmlFor={`sync-rule-value-${rule.id}`}
																>
																	Matcher value
																</FieldLabel>
																<FieldContent>
																	<Input
																		id={`sync-rule-value-${rule.id}`}
																		value={draft.matcherValue}
																		onChange={(event) =>
																			setRuleDrafts((current) => ({
																				...current,
																				[rule.id]: {
																					...draft,
																					matcherValue: event.target.value,
																				},
																			}))
																		}
																	/>
																</FieldContent>
															</Field>
														</div>
														<div className="flex flex-wrap gap-3">
															<Button
																disabled={isBusy}
																onClick={() => {
																	setStatusMessage(null);
																	syncMutation.mutate({
																		kind: "update-rule",
																		profileId: selectedProfile.id,
																		ruleId: rule.id,
																		input: {
																			ruleOrder: draft.ruleOrder,
																			action: draft.action,
																			matcherType: draft.matcherType,
																			matcherValue: draft.matcherValue,
																			options: rule.options,
																		},
																	});
																}}
																type="button"
															>
																<Save className="size-4" />
																Save rule
															</Button>
															<Button
																disabled={isBusy}
																onClick={() => {
																	setStatusMessage(null);
																	syncMutation.mutate({
																		kind: "delete-rule",
																		profileId: selectedProfile.id,
																		ruleId: rule.id,
																	});
																}}
																type="button"
																variant="outline"
															>
																<Trash2 className="size-4" />
																Delete rule
															</Button>
														</div>
													</div>
												);
											})
										) : (
											<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
												No rule exists yet. Add one below.
											</p>
										)}
									</div>
									<Separator />
									<form
										className="space-y-4"
										onSubmit={(event) => {
											event.preventDefault();
											if (createRuleDraft.matcherValue.trim().length === 0) {
												return;
											}
											setStatusMessage(null);
											syncMutation.mutate({
												kind: "create-rule",
												profileId: selectedProfile.id,
												input: {
													ruleOrder: createRuleDraft.ruleOrder,
													action: createRuleDraft.action,
													matcherType: createRuleDraft.matcherType,
													matcherValue: createRuleDraft.matcherValue.trim(),
													options: {},
												},
											});
										}}
									>
										<div className="grid gap-4 md:grid-cols-4">
											{renderRuleOrderField(createRuleDraft, (value) =>
												setCreateRuleDraft((current) => ({
													...current,
													ruleOrder: value,
												})),
											)}
											{renderRuleActionField(createRuleDraft, (value) =>
												setCreateRuleDraft((current) => ({
													...current,
													action: value,
												})),
											)}
											{renderRuleMatcherField(createRuleDraft, (value) =>
												setCreateRuleDraft((current) => ({
													...current,
													matcherType: value,
												})),
											)}
											<Field>
												<FieldLabel htmlFor="sync-create-rule-value">
													Matcher value
												</FieldLabel>
												<FieldContent>
													<Input
														id="sync-create-rule-value"
														value={createRuleDraft.matcherValue}
														onChange={(event) =>
															setCreateRuleDraft((current) => ({
																...current,
																matcherValue: event.target.value,
															}))
														}
													/>
												</FieldContent>
											</Field>
										</div>
										<Button
											disabled={
												isBusy ||
												createRuleDraft.matcherValue.trim().length === 0
											}
											type="submit"
										>
											<Plus className="size-4" />
											Add rule
										</Button>
									</form>
								</>
							) : (
								<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
									Select a profile before editing rules.
								</p>
							)}
						</CardContent>
					</Card>
					<Card className="bg-muted/40">
						<CardHeader>
							<CardTitle>Library prerequisite</CardTitle>
							<CardDescription>
								Manual sync still depends on a normal library existing in the
								cloud.
							</CardDescription>
						</CardHeader>
						<CardContent>
							<Button asChild variant="outline">
								<Link to="/libraries">
									Open libraries
									<ArrowRight className="size-4" />
								</Link>
							</Button>
						</CardContent>
					</Card>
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

function renderTargetField(
	id: string,
	label: string,
	value: string,
	onChange: (value: string) => void,
) {
	return (
		<Field>
			<FieldLabel htmlFor={id}>{label}</FieldLabel>
			<FieldContent>
				<Input
					id={id}
					value={value}
					onChange={(event) => onChange(event.target.value)}
				/>
			</FieldContent>
		</Field>
	);
}

function renderRuleOrderField(
	draft: SyncRuleDraft,
	onChange: (value: number) => void,
) {
	return (
		<Field>
			<FieldLabel>Rule order</FieldLabel>
			<FieldContent>
				<Input
					type="number"
					value={String(draft.ruleOrder)}
					onChange={(event) => onChange(Number(event.target.value) || 0)}
				/>
			</FieldContent>
		</Field>
	);
}

function renderRuleActionField(
	draft: SyncRuleDraft,
	onChange: (value: SyncRuleDraft["action"]) => void,
) {
	return (
		<Field>
			<FieldLabel>Action</FieldLabel>
			<FieldContent>
				<Select
					onValueChange={(value) => onChange(value as SyncRuleDraft["action"])}
					value={draft.action}
				>
					<SelectTrigger>
						<SelectValue placeholder="Select an action" />
					</SelectTrigger>
					<SelectContent>
						{Object.values(AppCoreRuleAction).map((value) => (
							<SelectItem key={value} value={value}>
								{value}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</FieldContent>
		</Field>
	);
}

function renderRuleMatcherField(
	draft: SyncRuleDraft,
	onChange: (value: SyncRuleDraft["matcherType"]) => void,
) {
	return (
		<Field>
			<FieldLabel>Matcher type</FieldLabel>
			<FieldContent>
				<Select
					onValueChange={(value) =>
						onChange(value as SyncRuleDraft["matcherType"])
					}
					value={draft.matcherType}
				>
					<SelectTrigger>
						<SelectValue placeholder="Select a matcher" />
					</SelectTrigger>
					<SelectContent>
						{Object.values(AppCoreRuleMatcherType).map((value) => (
							<SelectItem key={value} value={value}>
								{value}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</FieldContent>
		</Field>
	);
}
