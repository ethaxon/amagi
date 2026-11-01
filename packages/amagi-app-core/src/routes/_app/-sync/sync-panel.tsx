import FolderSync from "@lucide/solid/icons/folder-sync";
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	Match,
	Show,
	Switch,
	snapshot,
	untrack,
} from "solid-js";
import { toast } from "solid-sonner";
import {
	apiLibrariesQueryKey,
	apiLibraryTreeQueryKey,
	apiSearchQueryKey,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { ConfirmDialog, Dialog } from "../../../components/ui/dialog";
import { CheckboxField } from "../../../components/ui/field";
import { IconTile, IconTileTone } from "../../../components/ui/icon-tile";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { type SimpleMessageKey, useI18n } from "../../../i18n";
import {
	buildSyncResolutionRequest,
	type LocalBookmarkSyncClient,
	LocalSyncStatus,
	MergePlanStatus,
	parseSyncSelection,
	type RebuildMappingsResult,
	type SyncBindingInput,
	type SyncBindingRef,
	type SyncPeerBindingView,
	type SyncPreset,
	type SyncResolvePlanRequest,
} from "../../../sync";
import {
	type LocalPreview,
	type LocalPreviewReference,
	localPreviewReferenceSchema,
	referenceForPreview,
	restoreLocalPreview,
} from "../../../sync/local-preview";
import { draftSchema, useDraft, useViewState } from "../../../view-session";
import { Exclusions } from "../-transfer-parts";
import { applyBlockerLabels, syncErrorLabel } from "./merge-plan-labels";
import {
	ApplyBlocker,
	applyBlocker,
	unresolvedConflictCount,
} from "./merge-plan-model";
import { MergePreviewTree } from "./merge-preview-tree";
import { PeerBindingBar } from "./peer-binding-bar";
import { RebuildMappings } from "./rebuild-mappings";
import { WrapperRootCard } from "./wrapper-root-card";

/** Links a browser folder to a library folder, and merges the two. */
export function SyncPanel(props: {
	client: LocalBookmarkSyncClient;
	savedPreset?: SyncPreset;
	onSavePreset?: (preset: SyncPreset) => Promise<void>;
	queryKey: readonly string[];
	/** The page is saving something a sync depends on. */
	busy: boolean;
	/** The active draft plan's decisions changed before apply. */
	onPlanUpdated: () => void;
	/** The server's record of plans, cursors, or mappings changed. */
	onRecorded: () => void;
}) {
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const { apiClient, apiBaseUrl, selectedAuthSource } = useAppServices();

	const [error, setError] = createSignal<{
		title: SimpleMessageKey;
		cause: unknown;
	} | null>(null);
	const scope = useDraft(() => ({
		key: "scope",
		schema: draftSchema({
			anchorId: "string | null",
			paths: "string",
			titles: "string",
			replace: "boolean",
		}),
		base: {
			anchorId: null as string | null,
			paths: "",
			titles: "",
			replace: false,
		},
	}));
	const [anchorId, setAnchorId] = scope.field("anchorId");
	const [paths, setPaths] = scope.field("paths");
	const [titles, setTitles] = scope.field("titles");
	const [replace, setReplace] = scope.field("replace");

	const [previewReference, setPreviewReference] = useViewState(() => ({
		key: "preview",
		initial: null as LocalPreviewReference | null,
		schema: localPreviewReferenceSchema,
	}));
	// The preview on screen when the host was closed. Either side may have moved
	// since, so it is checked before it is shown, and never applied by itself.
	const resumed = untrack(() =>
		props.client.reopenPreview ? previewReference() : null,
	);
	const resumedInputs = untrack(scope.values);
	const resumedQuery = useQuery(() => {
		const { client } = props;
		return {
			queryKey: ["reopen-preview", resumed?.planId],
			queryFn: async () =>
				resumed
					? restoreLocalPreview({
							client,
							reference: resumed,
							inputs: resumedInputs,
						})
					: null,
			enabled: resumed !== null,
			gcTime: 0,
			staleTime: Number.POSITIVE_INFINITY,
			retry: false,
		};
	});
	/** `undefined` until something here replaces what was resumed. */
	const [currentPlan, setCurrentPlan] = createSignal<LocalPreview | null>();
	const resuming = () => resumed !== null && currentPlan() === undefined;
	const checking = () => resuming() && resumedQuery.isLoading;
	const active = createMemo((): LocalPreview | null => {
		const current = currentPlan();
		if (current !== undefined) return current;
		return resumed && resumedQuery.isSuccess
			? (resumedQuery.data ?? null)
			: null;
	});
	const outdated = createMemo(
		() => resumed !== null && resumedQuery.isSuccess && !resumedQuery.data,
	);
	// Said once: the next time the host opens there is nothing left to check.
	createEffect(outdated, (isOutdated) => {
		if (isOutdated && currentPlan() === undefined) setPreviewReference(null);
	});
	const setActive = (next: LocalPreview | null) => {
		setCurrentPlan(next);
		setPreviewReference(next ? referenceForPreview(next) : null);
	};
	const [confirming, setConfirming] = createSignal(false);
	const [rebuilding, setRebuilding] = createSignal(false);

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
	const librariesKey = createMemo(() =>
		apiLibrariesQueryKey(connectionOptions()),
	);
	const bindingsKey = createMemo(() => [...props.queryKey, "bindings"]);
	const stateKey = createMemo(() => [...props.queryKey, "state"]);
	const stateQuery = useQuery(() => {
		const { client } = props;
		return {
			queryKey: stateKey(),
			queryFn: async () => (await client.readStatus?.()) ?? null,
			staleTime: 0,
		};
	});
	// A plan on screen says itself what is left to do.
	const unfinished = createMemo(
		() =>
			active() === null &&
			stateQuery.isSuccess &&
			stateQuery.data?.status === LocalSyncStatus.RecoveryRequired,
	);
	const refreshState = () =>
		void queryClient.invalidateQueries({ queryKey: stateKey() });
	const anchorsQuery = useQuery(() => {
		const { client } = props;
		return {
			queryKey: [...props.queryKey, "anchors"],
			queryFn: () => client.listBookmarkAnchors(),
			staleTime: 0,
		};
	});
	const bindingsQuery = useQuery(() => {
		const { client } = props;
		return {
			queryKey: bindingsKey(),
			queryFn: () => client.listBindings(),
		};
	});
	const librariesQuery = useQuery(() => {
		const activeClient = apiClient();
		return {
			queryKey: librariesKey(),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listLibraries();
			},
			enabled: activeClient !== null,
		};
	});
	const anchors = createMemo(() =>
		anchorsQuery.isSuccess ? (anchorsQuery.data ?? []) : [],
	);
	const bindings = createMemo(() =>
		bindingsQuery.isSuccess ? (bindingsQuery.data ?? []) : [],
	);
	const libraries = createMemo(() =>
		librariesQuery.isSuccess
			? (librariesQuery.data ?? []).filter(
					(library) => library.kind === "normal",
				)
			: [],
	);
	const loadError = () =>
		anchorsQuery.error ?? bindingsQuery.error ?? librariesQuery.error;

	const saveMutation = useMutation(() => ({
		mutationFn: (binding: SyncBindingInput) =>
			props.client.upsertBinding(binding),
		onSuccess: (saved) => {
			queryClient.setQueryData<SyncPeerBindingView[]>(
				bindingsKey(),
				(current = []) => [
					...current.filter((binding) => binding.id !== saved.id),
					saved,
				],
			);
		},
	}));
	const unlinkMutation = useMutation(() => ({
		mutationFn: (bindingId: string) =>
			props.client.deleteBinding({ bindingId }),
		onSuccess: (_result, bindingId) => {
			queryClient.setQueryData<SyncPeerBindingView[]>(
				bindingsKey(),
				(current = []) => current.filter((binding) => binding.id !== bindingId),
			);
		},
	}));
	const previewMutation = useMutation(() => ({
		mutationFn: (preset: SyncPreset) => props.client.preview(preset),
	}));
	const resolveMutation = useMutation(() => ({
		mutationFn: (input: { planId: string; request: SyncResolvePlanRequest }) =>
			props.client.resolve(input),
	}));
	const applyMutation = useMutation(() => ({
		mutationFn: (current: LocalPreview) =>
			props.client.applyAndAck({
				planId: current.plan.planId,
				binding: current.binding,
			}),
		// A browser write can stop halfway, so both sides are always read again.
		onSettled: (_result, _error, current) => {
			void queryClient.invalidateQueries({ queryKey: props.queryKey });
			void queryClient.invalidateQueries({
				queryKey: librariesKey(),
				exact: true,
			});
			void queryClient.invalidateQueries({
				queryKey: apiLibraryTreeQueryKey(
					connectionOptions(),
					current.binding.libraryId,
				),
			});
			void queryClient.invalidateQueries({
				queryKey: apiSearchQueryKey(connectionOptions()),
			});
			props.onRecorded();
		},
	}));
	const rebuildMutation = useMutation(() => ({
		mutationFn: async (dryRun: boolean) => {
			if (!props.client.rebuildPeerMappings) {
				throw new Error("this host cannot rebuild mappings");
			}
			return props.client.rebuildPeerMappings({ dryRun });
		},
	}));
	const rebuildMappings = async (
		dryRun: boolean,
	): Promise<RebuildMappingsResult> => {
		const result = await rebuildMutation.mutate(dryRun);
		if (!dryRun) {
			setRebuilding(false);
			setError(null);
			// Planned against the old mappings.
			setActive(null);
			const { createdMappings, preservedMappings, prunedMappings } =
				result.summary;
			toast.success(t("sync.mappingsRebuilt"), {
				description: t("sync.keptLinksKeptAddedAdded", {
					kept: preservedMappings,
					added: createdMappings,
					removed: prunedMappings,
				}),
			});
			refreshState();
			props.onRecorded();
		}
		return result;
	};
	const busy = () =>
		props.busy ||
		checking() ||
		rebuildMutation.isPending ||
		saveMutation.isPending ||
		unlinkMutation.isPending ||
		previewMutation.isPending ||
		resolveMutation.isPending ||
		applyMutation.isPending;

	const run = async (title: SimpleMessageKey, action: () => Promise<void>) => {
		setError(null);
		try {
			await action();
			return true;
		} catch (cause) {
			setError({ title, cause });
			return false;
		}
	};
	const resolve = async (request: Partial<SyncResolvePlanRequest>) => {
		const current = active();
		if (!current) {
			return false;
		}
		return run("syncPlan.decisionNotSaved", async () => {
			const plan = await resolveMutation.mutate({
				planId: current.plan.planId,
				request: buildSyncResolutionRequest(request),
			});
			setActive({ ...current, plan });
			props.onPlanUpdated();
		});
	};

	return (
		<section
			aria-label={t("syncPlan.folderSync")}
			class="surface panel-padding form-stack"
		>
			<div class="flex items-start gap-3">
				<IconTile tone={IconTileTone.Seafoam}>
					<FolderSync />
				</IconTile>
				<div class="min-w-0 flex-1">
					<div class="flex items-center justify-between gap-2">
						<h2 class="section-title">{t("syncPlan.folderSync")}</h2>
						<Show when={props.client.rebuildPeerMappings}>
							<button
								class="btn btn-ghost -my-1.5 btn-sm flex-none"
								disabled={busy()}
								onClick={() => setRebuilding(true)}
								title={t("sync.matchBrowsersBookmarksLibraryAgain")}
								type="button"
							>
								{t("sync.rebuildMappings")}
							</button>
						</Show>
					</div>
					<p class="caption">{t("syncPlan.folderSyncHint")}</p>
				</div>
			</div>
			<Show when={resuming() && (outdated() || resumedQuery.isError)}>
				<Notice tone={NoticeTone.Warning}>{t("syncPlan.reopenFailed")}</Notice>
			</Show>
			<Show when={unfinished()}>
				<Notice title={t("syncPlan.unfinishedTitle")} tone={NoticeTone.Warning}>
					{t("syncPlan.unfinishedHint")}
				</Notice>
			</Show>
			<Switch>
				<Match when={loadError()}>
					{(cause) => (
						<Notice
							actions={
								<button
									class="btn btn-sm"
									onClick={() => {
										void anchorsQuery.refetch();
										void bindingsQuery.refetch();
										void librariesQuery.refetch();
									}}
									type="button"
								>
									{t("common.retry")}
								</button>
							}
							title={t("syncPlan.linksCouldNotBeLoaded")}
							tone={NoticeTone.Error}
						>
							{syncErrorLabel(cause(), t)}
						</Notice>
					)}
				</Match>
				<Match
					when={
						anchorsQuery.isLoading ||
						bindingsQuery.isLoading ||
						librariesQuery.isLoading
					}
				>
					<p class="muted" role="status">
						{t("sync.loadingFolders")}
					</p>
				</Match>
				<Match when={libraries().length === 0}>
					<p class="muted">{t("syncPlan.noNormalLibrary")}</p>
				</Match>
				<Match when={libraries().length > 0}>
					<PeerBindingBar
						anchors={anchors()}
						bindings={bindings()}
						busy={busy()}
						libraries={libraries()}
						anchorId={anchorId()}
						onAnchorChange={(id) => {
							setAnchorId(id);
							setReplace(false);
							setActive(null);
						}}
						onEdit={() => {
							setReplace(false);
							setActive(null);
							setError(null);
						}}
						onPreview={(binding) => {
							// Plain, since it crosses to the extension's background.
							const ref: SyncBindingRef = {
								id: binding.id,
								libraryId: binding.libraryId,
								profileId: binding.profileId,
								remoteSubtreeRootId: binding.remoteSubtreeRootId,
								localAnchorExternalId: binding.localAnchorExternalId,
							};
							void run("common.previewCouldNotMade", async () => {
								const selection = parseSyncSelection({
									direction: binding.direction,
									paths: paths(),
									titles: titles(),
									replace: replace(),
								});
								const plan = await previewMutation.mutate({
									binding: ref,
									directionOverride: binding.direction,
									selection,
								});
								setActive({ binding: ref, plan, selection });
								refreshState();
								props.onRecorded();
							});
						}}
						onSave={(binding) =>
							run("syncPlan.linkNotSaved", async () => {
								await saveMutation.mutate(binding);
								setActive(null);
							})
						}
						onUnlink={(binding) => {
							const bindingId = binding.id;
							void run("syncPlan.linkNotRemoved", async () => {
								await unlinkMutation.mutate(bindingId);
								setActive(null);
								refreshState();
							});
						}}
						extraActions={
							<Show when={props.savedPreset}>
								{(preset) => (
									<button
										type="button"
										class="btn"
										disabled={busy()}
										onClick={() =>
											void run("common.previewCouldNotMade", async () => {
												const saved = snapshot(preset());
												const plan = await previewMutation.mutate(saved);
												setAnchorId(saved.binding.localAnchorExternalId);
												setPaths(saved.selection.excludePaths.join("\n"));
												setTitles(saved.selection.excludeTitles.join("\n"));
												setReplace(saved.selection.replaceDestination);
												setActive({
													binding: saved.binding,
													plan,
													selection: saved.selection,
												});
												refreshState();
												props.onRecorded();
											})
										}
									>
										{t("sync.previewPreset")}
									</button>
								)}
							</Show>
						}
					>
						<div class="control-stack">
							<Exclusions
								idPrefix="sync-plan"
								paths={paths()}
								titles={titles()}
								onPathsChange={(value) => {
									setActive(null);
									setPaths(value);
								}}
								onTitlesChange={(value) => {
									setActive(null);
									setTitles(value);
								}}
							/>
							<CheckboxField
								checked={replace()}
								label={t("transfer.replaceOneWay")}
								onChange={(value) => {
									setActive(null);
									setReplace(value);
								}}
							/>
						</div>
					</PeerBindingBar>
				</Match>
			</Switch>
			<Show when={previewMutation.isPending}>
				<p class="muted" role="status">
					{t("syncPlan.comparing")}
				</p>
			</Show>
			<Show when={error()}>
				{(current) => (
					<Notice title={t(current().title)} tone={NoticeTone.Error}>
						{syncErrorLabel(current().cause, t)}
					</Notice>
				)}
			</Show>
			<Show when={active()?.plan}>
				{(plan) => {
					// An applied plan is only left to finish.
					const locked = () =>
						busy() ||
						(plan().status !== MergePlanStatus.Draft &&
							plan().status !== MergePlanStatus.Ready);
					const planId = createMemo(() => plan().planId);
					const blocker = createMemo(() => applyBlocker(plan()));
					const blockedReason = createMemo(() => {
						const current = blocker();
						switch (current) {
							case null:
								return null;
							case ApplyBlocker.Conflicts:
								return t("syncPlan.blockedByConflicts", {
									count: unresolvedConflictCount(plan()),
								});
							default:
								return t(applyBlockerLabels[current]);
						}
					});
					return (
						<section
							aria-label={t("syncPlan.mergePreview")}
							class="form-stack divided-section"
						>
							<Show when={plan().isInitialReconcile}>
								<Notice tone={NoticeTone.Info}>
									{t("syncPlan.initialReconcileHint")}
								</Notice>
							</Show>
							<Show when={plan().wrapperRootSuggestion}>
								{(suggestion) => (
									<WrapperRootCard
										busy={locked()}
										onDecide={(wrapperDecision) =>
											void resolve({ wrapperDecision })
										}
										onReset={() =>
											void resolve({
												resetItemIds: [suggestion().suggestionId],
											})
										}
										suggestion={suggestion()}
									/>
								)}
							</Show>
							{/* A new plan starts with a fresh review. */}
							<Show keyed when={planId()}>
								<MergePreviewTree
									busy={locked()}
									onBulk={(kind) =>
										void resolve({
											bulkAction: { kind, conflictKindFilter: null },
										})
									}
									onClearResolutions={() =>
										void resolve({ clearResolutions: true })
									}
									onDecide={(resolution) =>
										resolve({ itemResolutions: [resolution] })
									}
									onReset={(itemId) => void resolve({ resetItemIds: [itemId] })}
									plan={plan()}
								/>
							</Show>
							<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 divided-section">
								<dl class="flex flex-wrap gap-x-6 gap-y-2">
									<For
										each={[
											{
												label: t("sync.cloudToBrowser"),
												summary: t("syncPlan.changeCounts", {
													created: plan().summary.localCreates,
													updated: plan().summary.localUpdates,
													moved: plan().summary.localMoves,
													deleted: plan().summary.localDeletes,
												}),
											},
											{
												label: t("sync.browserToCloud"),
												summary: t("syncPlan.changeCounts", {
													created: plan().summary.serverCreates,
													updated: plan().summary.serverUpdates,
													moved: plan().summary.serverMoves,
													deleted: plan().summary.serverDeletes,
												}),
											},
										]}
										keyed={(entry) => entry.label}
									>
										{(entry) => (
											<div>
												<dt class="muted text-xs">{entry().label}</dt>
												<dd class="text-[0.8125rem] tabular-nums">
													{entry().summary}
												</dd>
											</div>
										)}
									</For>
								</dl>
								<div class="flex flex-wrap items-center gap-3">
									<p
										aria-live="polite"
										class="muted text-[0.8125rem]"
										id="sync-plan-apply-blocker"
									>
										{blockedReason()}
									</p>
									<Show when={props.onSavePreset}>
										{(save) => (
											<button
												class="btn"
												type="button"
												onClick={() =>
													void run("sync.savePreset", async () => {
														const current = active();
														if (!current) return;
														await save()({
															binding: {
																...current.binding,
																profileId: current.plan.profileId,
															},
															directionOverride: current.plan.direction,
															selection: snapshot(current.selection),
														});
														toast.success(t("sync.presetSaved"));
													})
												}
											>
												{t("sync.savePreset")}
											</button>
										)}
									</Show>
									<button
										aria-describedby="sync-plan-apply-blocker"
										class="btn btn-primary"
										disabled={busy() || blocker() !== null}
										onClick={() => setConfirming(true)}
										type="button"
									>
										{applyMutation.isPending
											? t("syncPlan.applying")
											: t("syncPlan.applyMerge")}
									</button>
								</div>
							</div>
						</section>
					);
				}}
			</Show>
			<ConfirmDialog
				confirmLabel={t("syncPlan.applyMerge")}
				onCancel={() => setConfirming(false)}
				onConfirm={() => {
					setConfirming(false);
					const current = active();
					if (!current) {
						return;
					}
					void run("sync.mergeDidNotFinish", async () => {
						const result = await applyMutation.mutate(current);
						setActive(null);
						setAnchorId(result.localAnchorExternalId);
						toast.success(t("syncPlan.mergeApplied"), {
							description: t("syncPlan.syncedAtClock", {
								clock: result.baseClock,
							}),
						});
					});
				}}
				open={confirming()}
				title={t("syncPlan.applyThisMerge")}
			>
				{t("syncPlan.applyMergeExplanation")}
			</ConfirmDialog>
			<Dialog
				onClose={() => setRebuilding(false)}
				open={rebuilding()}
				title={t("sync.rebuildMappings")}
			>
				<RebuildMappings
					onCancel={() => setRebuilding(false)}
					onRebuild={rebuildMappings}
				/>
			</Dialog>
		</section>
	);
}
