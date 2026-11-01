import Plus from "@lucide/solid/icons/plus";
import { useIsMutating, useQuery, useQueryClient } from "@tanstack/solid-query";
import {
	createFileRoute,
	Link,
	Outlet,
	useNavigate,
	useParams,
} from "@tanstack/solid-router";
import { createMemo, For, Match, Show, Switch } from "solid-js";
import {
	apiAuditEventsQueryKey,
	apiConflictsQueryKey,
	apiSpokesQueryKey,
	apiSyncPreviewsQueryKey,
	ScheduleIntervalMinutes,
	SyncProfileMode,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { Page } from "../../../components/ui/page";
import { ReloadButton } from "../../../components/ui/reload-button";
import { useI18n } from "../../../i18n";
import {
	SYNC_PROFILE_MUTATION_KEY,
	useSyncProfiles,
} from "../-sync/profile-queries";
import { RecentPreviews } from "../-sync/recent-previews";
import { ScheduledSyncControls } from "../-sync/scheduled-sync-controls";
import { SyncPanel } from "../-sync/sync-panel";

const RECENT_PREVIEW_LIMIT = 15;

export const Route = createFileRoute("/_app/sync")({
	staticData: { resume: true },
	component: SyncLayout,
});

/**
 * What every sync page shares: this browser's own link and schedule, the list of
 * profiles, and the latest previews.
 */
function SyncLayout() {
	const { t } = useI18n();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const {
		apiClient: client,
		localBookmarkSync: localBookmarkSyncClient,
		scheduledSync: scheduledSyncClient,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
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

	const { query: profilesQuery, profiles } = useSyncProfiles();
	const params = useParams({ strict: false });
	const savedSchedule = useQuery(() => ({
		queryKey: scheduledSyncKey(),
		enabled: scheduledSyncClient !== null,
		staleTime: 0,
		queryFn: () => scheduledSyncClient?.readStatus() ?? null,
	}));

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

	const changing = useIsMutating(() => ({
		mutationKey: SYNC_PROFILE_MUTATION_KEY,
	}));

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
									busy={changing() > 0}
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
					<Match when={profilesQuery.isSuccess}>
						<div class="control-stack">
							<Show when={profiles().length > 0}>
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
												void navigate({
													params: { profileId: event.currentTarget.value },
													to: "/sync/$profileId",
												})
											}
											value={params().profileId ?? ""}
										>
											<Show when={!params().profileId}>
												<option disabled value="">
													{t("sync.newProfile")}
												</option>
											</Show>
											<For each={profiles()} keyed={(profile) => profile.id}>
												{(profile) => (
													<option value={profile().id}>{profile().name}</option>
												)}
											</For>
										</select>
									</div>
									<Link
										aria-label={t("sync.newProfile")}
										class="btn btn-sm ml-auto"
										title={t("sync.newProfile")}
										to="/sync/new"
									>
										<Plus aria-hidden="true" class="size-4" />
										<span class="hidden @min-[40rem]/page:inline">
											{t("sync.newProfile")}
										</span>
									</Link>
								</div>
							</Show>
							<div class="flex">
								<Show when={profiles().length > 0}>
									<nav
										aria-label={t("sync.profiles")}
										class="side-pane sticky top-0 max-h-full self-start"
									>
										<ul>
											<For each={profiles()} keyed={(entry) => entry.id}>
												{(entry) => (
													<li>
														<Link
															class="row w-full gap-2 px-3 text-left"
															data-selected={
																entry().id === params().profileId
																	? "true"
																	: undefined
															}
															params={{ profileId: entry().id }}
															to="/sync/$profileId"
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
														</Link>
													</li>
												)}
											</For>
										</ul>
									</nav>
								</Show>
								<div class="@container/profile min-w-0 flex-1">
									<Outlet />
								</div>
							</div>
						</div>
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
		</Page>
	);
}
