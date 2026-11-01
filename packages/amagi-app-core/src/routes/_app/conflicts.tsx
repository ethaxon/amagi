import Check from "@lucide/solid/icons/check";
import GitCompareArrows from "@lucide/solid/icons/git-compare-arrows";
import {
	keepPreviousData,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/solid-query";
import { createFileRoute, useNavigate } from "@tanstack/solid-router";
import { type } from "arktype";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { toast } from "solid-sonner";
import type { AppCoreSyncConflictView } from "../../api-client";
import {
	AppCoreConflictResolution,
	AppCoreConflictState,
	apiAuditEventsQueryKey,
	apiConflictsQueryKey,
	apiLibrariesQueryKey,
	apiSpokesQueryKey,
	apiSyncProfilesQueryKey,
} from "../../api-client";
import { useAppServices } from "../../app";
import { ConfirmDialog } from "../../components/ui/dialog";
import { EmptyState } from "../../components/ui/empty-state";
import { Field } from "../../components/ui/field";
import { IconTile, IconTileTone } from "../../components/ui/icon-tile";
import { Notice, NoticeTone } from "../../components/ui/notice";
import { Page } from "../../components/ui/page";
import { RecordDetails } from "../../components/ui/record-details";
import { ReloadButton } from "../../components/ui/reload-button";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { Timestamp } from "../../components/ui/timestamp";
import { type SimpleMessageKey, useI18n } from "../../i18n";
import { formatPeerLabel } from "./-peer-labels";

import {
	conflictActionDescriptions,
	conflictResolutionGroups,
	conflictResolutionLabels,
	conflictSummaryLabel,
	conflictTypeLabel,
	describeExecutedAction,
} from "./-sync/sync-labels";

// A plain string, so a stale or hand-edited state falls back instead of failing the route.
const conflictsSearchSchema = type({
	"state?": "string | undefined",
	"libraryId?": "string | undefined",
});

const stateOptions: ReadonlyArray<{
	value: AppCoreConflictState;
	label: SimpleMessageKey;
}> = [
	{ value: AppCoreConflictState.Open, label: "conflicts.open" },
	{ value: AppCoreConflictState.Resolved, label: "conflicts.resolved" },
	{ value: AppCoreConflictState.All, label: "conflicts.all" },
];

const emptyTitles: Record<AppCoreConflictState, SimpleMessageKey> = {
	[AppCoreConflictState.Open]: "conflicts.noOpenConflicts",
	[AppCoreConflictState.Resolved]: "conflicts.noResolvedConflicts",
	[AppCoreConflictState.All]: "conflicts.noConflicts",
};

const resolutionQuestions: Record<AppCoreConflictResolution, SimpleMessageKey> =
	{
		[AppCoreConflictResolution.KeepServer]: "conflicts.keepTheServersVersion",
		[AppCoreConflictResolution.KeepLocal]: "conflicts.keepTheBrowsersVersion",
		[AppCoreConflictResolution.DuplicateBoth]: "conflicts.keepBothVersions",
		[AppCoreConflictResolution.SkipOrExclude]: "conflicts.leaveOutSync",
		[AppCoreConflictResolution.MarkResolved]:
			"conflicts.markThisConflictResolved",
	};

export const Route = createFileRoute("/_app/conflicts")({
	staticData: { resume: true },
	validateSearch: conflictsSearchSchema.onUndeclaredKey("delete"),
	component: ConflictsRoute,
});

interface ResolutionDraft {
	conflictId: string;
	conflictType: string;
	resolution: AppCoreConflictResolution;
	note: string;
	execute: boolean;
}

function ConflictsRoute() {
	const { t } = useI18n();
	const navigate = useNavigate({ from: "/conflicts" });
	const queryClient = useQueryClient();
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();

	const search = Route.useSearch();
	// Outlives the dialog, so a failed request does not lose the note.
	const [draft, setDraft] = createSignal<ResolutionDraft | null>(null);
	const [confirming, setConfirming] = createSignal(false);

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
	const state = createMemo(
		() =>
			stateOptions.find((option) => option.value === search().state)?.value ??
			AppCoreConflictState.Open,
	);

	const librariesQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: apiLibrariesQueryKey(connectionOptions()),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listLibraries();
			},
			enabled: activeClient !== null,
			placeholderData: keepPreviousData,
		};
	});
	const libraries = createMemo(() =>
		librariesQuery.isSuccess ? (librariesQuery.data ?? []) : [],
	);
	const libraryId = createMemo(() => {
		const requested = search().libraryId;
		return !librariesQuery.isSuccess ||
			libraries().some((library) => library.id === requested)
			? requested
			: undefined;
	});

	const conflictsQuery = useQuery(() => {
		const activeClient = client();
		const filter = { state: state(), libraryId: libraryId() };
		return {
			queryKey: apiConflictsQueryKey(connectionOptions(), filter),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listConflicts(filter);
			},
			enabled: activeClient !== null,
			placeholderData: keepPreviousData,
		};
	});
	const conflicts = createMemo(() =>
		conflictsQuery.isSuccess ? (conflictsQuery.data ?? []) : [],
	);

	const resolveMutation = useMutation(() => ({
		mutationFn: async (input: ResolutionDraft) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			const note = input.note.trim();
			return activeClient.resolveConflict({
				conflictId: input.conflictId,
				input: {
					resolution: input.resolution,
					...(note ? { note } : {}),
					...(conflictActionDescriptions[input.resolution] !== null
						? { execute: input.execute }
						: {}),
				},
			});
		},
		onSuccess: ({ executedAction }, input) => {
			toast.success(t("conflicts.conflictResolved"), {
				description: executedAction
					? describeExecutedAction(executedAction, t)
					: t(conflictResolutionLabels[input.resolution]),
			});
		},
		onError: (error) => {
			toast.error(t("conflicts.theConflictWasNotResolved"), {
				description: error instanceof Error ? error.message : String(error),
			});
		},
		// It may have been resolved elsewhere, so re-read after a failure too.
		onSettled: async (_conflict, _error, input) => {
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: apiConflictsQueryKey(connectionOptions()),
				}),
				queryClient.invalidateQueries({
					queryKey: apiSpokesQueryKey(connectionOptions()),
				}),
				queryClient.invalidateQueries({
					queryKey: apiAuditEventsQueryKey(connectionOptions()),
				}),
				// Carrying it out may add a folder or a rule.
				...(input.execute
					? [
							queryClient.invalidateQueries({
								queryKey: apiLibrariesQueryKey(connectionOptions()),
							}),
							queryClient.invalidateQueries({
								queryKey: apiSyncProfilesQueryKey(connectionOptions()),
							}),
						]
					: []),
			]);
		},
	}));

	const actionDescription = createMemo(() => {
		const resolution = draft()?.resolution;
		return resolution ? conflictActionDescriptions[resolution] : null;
	});
	const willExecute = createMemo(
		() => actionDescription() !== null && draft()?.execute === true,
	);

	return (
		<Page
			actions={
				<ReloadButton
					busy={conflictsQuery.isFetching}
					onReload={() => void conflictsQuery.refetch()}
				/>
			}
			layout="fill"
			title={t("common.conflicts")}
		>
			<div class="flex h-full flex-col">
				<div class="flex flex-none flex-col gap-2 page-gutter pb-4 @min-[40rem]/page:flex-row @min-[40rem]/page:pb-5 @min-[40rem]/page:gap-(--cluster-gap) @min-[40rem]/page:items-center">
					<div class="@min-[40rem]/page:w-72">
						<SegmentedControl
							legend={t("conflicts.showConflicts")}
							name="conflict-state"
							onChange={(next) =>
								void navigate({
									replace: true,
									search: (current) => ({
										...current,
										state:
											next === AppCoreConflictState.Open ? undefined : next,
									}),
								})
							}
							options={stateOptions.map((option) => ({
								...option,
								label: t(option.label),
							}))}
							value={state()}
						/>
					</div>
					<Show when={libraries().length > 1 || libraryId()}>
						<label class="sr-only" for="conflict-library">
							{t("common.library")}
						</label>
						<select
							class="select select-sm w-full @min-[40rem]/page:w-56"
							id="conflict-library"
							onChange={(event) => {
								const next = event.currentTarget.value;
								void navigate({
									replace: true,
									search: (current) => ({
										...current,
										libraryId: next || undefined,
									}),
								});
							}}
							value={libraryId() ?? ""}
						>
							<option value="">{t("common.allLibraries")}</option>
							<For each={libraries()} keyed={(library) => library.id}>
								{(library) => (
									<option value={library().id}>{library().name}</option>
								)}
							</For>
						</select>
					</Show>
				</div>
				<div class="workspace-sheet flex-1 overflow-y-auto">
					<Switch>
						<Match when={conflictsQuery.error}>
							{(error) => (
								<div class="p-4">
									<Notice
										actions={
											<button
												class="btn btn-sm"
												onClick={() => void conflictsQuery.refetch()}
												type="button"
											>
												{t("common.retry")}
											</button>
										}
										title={t("conflicts.conflictsCouldNotBeLoaded")}
										tone={NoticeTone.Error}
									>
										{error().message}
									</Notice>
								</div>
							)}
						</Match>
						<Match when={conflictsQuery.isLoading}>
							<p class="muted p-4" role="status">
								{t("conflicts.loadingConflicts")}
							</p>
						</Match>
						<Match when={conflicts().length === 0}>
							<EmptyState
								icon={<GitCompareArrows />}
								title={t(emptyTitles[state()])}
							>
								{t("conflicts.changesSyncPreviewCouldNot")}
							</EmptyState>
						</Match>
						<Match when={conflicts().length > 0}>
							<ul
								aria-label={t("common.conflicts")}
								class="divide-y divide-hairline"
							>
								<For each={conflicts()} keyed={(conflict) => conflict.id}>
									{(conflict) => (
										<ConflictEntry
											busy={resolveMutation.isPending}
											conflict={conflict()}
											onResolve={(resolution) => {
												const { id, conflictType } = conflict();
												setDraft((current) => {
													const kept =
														current?.conflictId === id ? current : null;
													return {
														conflictId: id,
														conflictType,
														resolution,
														note: kept?.note ?? "",
														execute: kept?.execute ?? true,
													};
												});
												setConfirming(true);
											}}
										/>
									)}
								</For>
							</ul>
						</Match>
					</Switch>
				</div>
			</div>
			<ConfirmDialog
				confirmLabel={t(
					conflictResolutionLabels[
						draft()?.resolution ?? AppCoreConflictResolution.MarkResolved
					],
				)}
				onCancel={() => setConfirming(false)}
				onConfirm={() => {
					const input = draft();
					setConfirming(false);
					if (input) {
						resolveMutation.mutate(input).then(
							() => setDraft(null),
							() => undefined,
						);
					}
				}}
				open={confirming()}
				title={t(
					resolutionQuestions[
						draft()?.resolution ?? AppCoreConflictResolution.MarkResolved
					],
				)}
			>
				<p class="mb-4">
					{willExecute()
						? t("conflicts.closesConflictRecordsChoiceCarries")
						: t("conflicts.closesConflictRecordsChoiceNo")}
				</p>
				<Show when={actionDescription()}>
					{(description) => (
						<div class="mb-4 flex items-start gap-2.5">
							<input
								aria-describedby="conflict-execute-hint"
								checked={draft()?.execute ?? true}
								class="checkbox checkbox-sm mt-0.5"
								id="conflict-execute"
								onChange={(event) => {
									const execute = event.currentTarget.checked;
									setDraft((current) =>
										current ? { ...current, execute } : current,
									);
								}}
								type="checkbox"
							/>
							<div class="min-w-0">
								<label class="font-semibold text-ink" for="conflict-execute">
									{t("conflicts.executeResolutionAction")}
								</label>
								<p class="text-[0.8125rem]" id="conflict-execute-hint">
									{t(description())}
								</p>
							</div>
						</div>
					)}
				</Show>
				<Field for="conflict-note" label={t("conflicts.noteOptional")}>
					<textarea
						class="textarea min-h-18 w-full"
						id="conflict-note"
						onInput={(event) => {
							const note = event.currentTarget.value;
							setDraft((current) => (current ? { ...current, note } : current));
						}}
						rows={2}
						value={draft()?.note ?? ""}
					/>
				</Field>
			</ConfirmDialog>
		</Page>
	);
}

function ConflictEntry(props: {
	conflict: AppCoreSyncConflictView;
	busy: boolean;
	onResolve: (resolution: AppCoreConflictResolution) => void;
}) {
	const { t } = useI18n();
	const open = createMemo(
		() => props.conflict.state === AppCoreConflictState.Open,
	);

	return (
		<li class="flex items-start gap-3 p-4 @min-[40rem]/page:px-5">
			<IconTile tone={open() ? IconTileTone.Brick : IconTileTone.Neutral}>
				<Show fallback={<Check />} when={open()}>
					<GitCompareArrows />
				</Show>
			</IconTile>
			<div class="min-w-0 flex-1">
				<div class="flex flex-wrap items-baseline justify-between gap-x-4">
					<h2 class="section-title break-words">
						{conflictTypeLabel(props.conflict.conflictType, t)}
					</h2>
					<span class="muted text-xs">
						<Timestamp fallback="" value={props.conflict.createdAt} />
					</span>
				</div>
				<p class="muted break-words text-[0.8125rem]">
					{t("common.libraryFromSource", {
						library: props.conflict.libraryName,
						source: formatPeerLabel(
							props.conflict.peerName,
							props.conflict.browserFamily,
						),
					})}
				</p>
				<p class="mt-1.5 max-w-2xl break-words">
					{conflictSummaryLabel(props.conflict, t)}
				</p>
				<RecordDetails value={props.conflict.details} />
				<Show
					fallback={
						<dl class="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[0.8125rem]">
							<dt class="muted">{t("conflicts.resolved")}</dt>
							<dd>
								<Timestamp
									fallback={t("conflicts.timeNotRecorded")}
									value={props.conflict.resolvedAt}
								/>
							</dd>
							<Show when={props.conflict.resolution}>
								{(resolution) => (
									<>
										<dt class="muted">{t("conflicts.choice")}</dt>
										<dd>{t(conflictResolutionLabels[resolution()])}</dd>
									</>
								)}
							</Show>
							<Show when={props.conflict.executedAction}>
								{(action) => (
									<>
										<dt class="muted">{t("common.action")}</dt>
										<dd>
											{describeExecutedAction(action(), t)}
											<RecordDetails value={action()} />
										</dd>
									</>
								)}
							</Show>
							<Show when={props.conflict.resolutionNote}>
								{(note) => (
									<>
										<dt class="muted">{t("conflicts.note")}</dt>
										<dd class="whitespace-pre-wrap break-words">{note()}</dd>
									</>
								)}
							</Show>
						</dl>
					}
					when={open()}
				>
					<div class="mt-4 cluster-row">
						<For each={conflictResolutionGroups}>
							{(group) => (
								<div class={["action-group", { "-ml-3": group.quiet }]}>
									<For each={group.resolutions}>
										{(resolution) => (
											<button
												class={["btn btn-sm", { "btn-ghost": group.quiet }]}
												disabled={props.busy}
												onClick={() => props.onResolve(resolution)}
												type="button"
											>
												{t(conflictResolutionLabels[resolution])}
											</button>
										)}
									</For>
								</div>
							)}
						</For>
					</div>
				</Show>
			</div>
		</li>
	);
}
