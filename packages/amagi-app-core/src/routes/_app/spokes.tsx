import AppWindow from "@lucide/solid/icons/app-window";
import MonitorSmartphone from "@lucide/solid/icons/monitor-smartphone";
import { keepPreviousData, useQuery } from "@tanstack/solid-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/solid-router";
import { type } from "arktype";
import { createMemo, For, latest, Match, Show, Switch } from "solid-js";
import type {
	SpokeDetailView,
	SyncPeerDetailView,
	SyncPeerLibraryProgress,
} from "../../api-client";
import { apiAuditEventsQueryKey, apiSpokesQueryKey } from "../../api-client";
import { useAppServices } from "../../app";
import { EmptyState } from "../../components/ui/empty-state";
import { IconTile, IconTileTone } from "../../components/ui/icon-tile";
import { Notice, NoticeTone } from "../../components/ui/notice";
import { Page } from "../../components/ui/page";
import { ReloadButton } from "../../components/ui/reload-button";
import { Timestamp } from "../../components/ui/timestamp";
import { useI18n } from "../../i18n";
import { platformName } from "../../spoke/environment";
import {
	describeBookmarkAccess,
	formatPeerLabel,
	peerLabels,
} from "./-peer-labels";
import { activityTypes, RecentActivity } from "./-recent-activity";

const ACTIVITY_LIMIT = 30;

// A plain string, so a stale or hand-edited type falls back instead of failing the route.
const spokesSearchSchema = type({
	"eventType?": "string | undefined",
});

export const Route = createFileRoute("/_app/spokes")({
	staticData: { resume: true },
	validateSearch: spokesSearchSchema.onUndeclaredKey("delete"),
	component: SpokesRoute,
});

function SpokesRoute() {
	const { t } = useI18n();
	const navigate = useNavigate({ from: "/spokes" });
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();
	const search = Route.useSearch();

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
	const spokesQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: apiSpokesQueryKey(connectionOptions()),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listSpokes();
			},
			enabled: activeClient !== null,
			placeholderData: keepPreviousData,
		};
	});
	const spokes = createMemo(() =>
		spokesQuery.isSuccess ? (spokesQuery.data ?? []) : [],
	);

	const activityType = createMemo(
		() => activityTypes.find((value) => value === search().eventType) ?? null,
	);
	const activityQuery = useQuery(() => {
		const activeClient = client();
		const eventType = activityType();
		const filter = {
			limit: ACTIVITY_LIMIT,
			...(eventType ? { eventType } : {}),
		};
		return {
			queryKey: apiAuditEventsQueryKey(connectionOptions(), filter),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listAuditEvents(filter);
			},
			enabled: activeClient !== null,
			placeholderData: keepPreviousData,
		};
	});
	const activity = createMemo(() =>
		activityQuery.isSuccess ? (activityQuery.data ?? []) : [],
	);

	return (
		<Page
			actions={
				<ReloadButton
					busy={spokesQuery.isFetching || activityQuery.isFetching}
					onReload={() => {
						void spokesQuery.refetch();
						void activityQuery.refetch();
					}}
				/>
			}
			title={t("common.spokes")}
		>
			<div class="page-columns page-gutter page-sections">
				<Switch>
					<Match when={spokesQuery.error}>
						{(error) => (
							<div>
								<Notice
									actions={
										<button
											class="btn btn-sm"
											onClick={() => void spokesQuery.refetch()}
											type="button"
										>
											{t("common.retry")}
										</button>
									}
									title={t("spokes.spokesCouldNotBeLoaded")}
									tone={NoticeTone.Error}
								>
									{error().message}
								</Notice>
							</div>
						)}
					</Match>
					<Match when={spokesQuery.isLoading}>
						<p class="muted" role="status">
							{t("spokes.loadingSpokes")}
						</p>
					</Match>
					<Match when={spokes().length === 0}>
						<EmptyState
							icon={<MonitorSmartphone />}
							title={t("spokes.noSpokesYet")}
						>
							{t("spokes.registrationHint")}
						</EmptyState>
					</Match>
					<Match when={spokes().length > 0}>
						<ul
							aria-label={t("common.spokes")}
							class="surface divide-y divide-hairline"
						>
							<For each={spokes()} keyed={(spoke) => spoke.id}>
								{(spoke) => (
									<SpokeEntry
										spoke={spoke()}
										duplicateName={spokes().some(
											(other) =>
												other.id !== spoke().id &&
												other.spokeName === spoke().spokeName,
										)}
									/>
								)}
							</For>
						</ul>
					</Match>
				</Switch>
				<RecentActivity
					error={activityQuery.error?.message ?? null}
					events={activity()}
					loading={activityQuery.isLoading}
					onRetry={() => void activityQuery.refetch()}
					onTypeChange={(eventType) =>
						void navigate({
							replace: true,
							search: { eventType: eventType ?? undefined },
						})
					}
					type={latest(activityType)}
					updating={
						activityQuery.isRefetching || activityQuery.isPlaceholderData
					}
				/>
			</div>
		</Page>
	);
}

function SpokeEntry(props: { spoke: SpokeDetailView; duplicateName: boolean }) {
	const labels = createMemo(() => peerLabels(props.spoke.syncPeers));
	const { t } = useI18n();
	return (
		<li class="panel-padding">
			<div class="flex items-start gap-3">
				<IconTile tone={IconTileTone.Seafoam}>
					<MonitorSmartphone />
				</IconTile>
				<div class="min-w-0 flex-1">
					<h2 class="section-title break-words">
						{props.spoke.spokeName}
						{props.duplicateName && ` · ${props.spoke.id.slice(-8)}`}
					</h2>
					<p class="muted break-words text-[0.8125rem]">
						{t("spokes.platformTypeTrustTrust", {
							platform: platformName(props.spoke.platform),
							type: props.spoke.spokeType,
							trust: props.spoke.trustLevel,
						})}
					</p>
					<p class="muted text-[0.8125rem]">
						{t("spokes.lastSeen")}{" "}
						<Timestamp
							fallback={t("spokes.never")}
							value={props.spoke.lastSeenAt}
						/>
					</p>
				</div>
			</div>
			<Show
				fallback={
					<p class="muted mt-3 @min-[40rem]/page:pl-11">
						{t("spokes.noBoundPeers")}
					</p>
				}
				when={props.spoke.syncPeers.length > 0}
			>
				<ul
					aria-label={t("spokes.boundPeers", {
						spoke: props.spoke.spokeName,
					})}
					class="mt-4 form-stack @min-[40rem]/page:pl-11"
				>
					<For each={props.spoke.syncPeers} keyed={(peer) => peer.id}>
						{(peer) => (
							<SyncPeerEntry
								peer={peer()}
								label={labels().get(peer().id) ?? peer().displayName}
							/>
						)}
					</For>
				</ul>
			</Show>
		</li>
	);
}

function SyncPeerEntry(props: { peer: SyncPeerDetailView; label: string }) {
	const { t } = useI18n();
	return (
		<li>
			<div class="flex items-start gap-3">
				<IconTile size="sm">
					<AppWindow />
				</IconTile>
				<div class="min-w-0 flex-1">
					<h3 class="break-words font-semibold">
						{formatPeerLabel(props.label, props.peer.browserFamily)}
						<Show when={props.peer.hostProfileName}>
							{(profileName) => (
								<span class="muted font-normal"> {profileName()}</span>
							)}
						</Show>
					</h3>
					<p class="muted text-[0.8125rem]">
						{t("spokes.accessLastSeen", {
							access: describeBookmarkAccess(props.peer.capabilities, t),
						})}{" "}
						<Timestamp
							fallback={t("spokes.never")}
							value={props.peer.lastSeenAt}
						/>
					</p>
					{/* Three short answers side by side; narrow pages stack them. */}
					<dl class="peer-facts">
						<div>
							<dt class="muted">{t("spokes.syncProfiles")}</dt>
							<dd>
								<ul>
									<For
										each={props.peer.matchedProfiles}
										fallback={<li>{t("spokes.noMatchingProfile")}</li>}
										keyed={(profile) => profile.id}
									>
										{(profile) => (
											<li class="break-words">
												<Link
													class="text-link"
													params={{ profileId: profile().id }}
													to="/sync/$profileId"
												>
													{profile().name}
												</Link>
												<Show when={profile().isSelectedDefault}>
													<span class="muted"> {t("spokes.default")}</span>
												</Show>
												<Show when={!profile().enabled}>
													<span class="muted"> {t("common.off")}</span>
												</Show>
											</li>
										)}
									</For>
								</ul>
							</dd>
						</div>
						<div>
							<dt class="muted">{t("common.libraries")}</dt>
							<dd>
								<ul class="space-y-1">
									<For
										each={props.peer.cursors}
										fallback={<li>{t("spokes.nothingSyncedYet")}</li>}
										keyed={(cursor) => cursor.libraryId}
									>
										{(cursor) => <LibraryProgressEntry progress={cursor()} />}
									</For>
								</ul>
							</dd>
						</div>
						<div>
							<dt class="muted">{t("common.conflicts")}</dt>
							<dd>
								<Show
									fallback={t("spokes.noneOpen")}
									when={props.peer.openConflictCount > 0}
								>
									<Link class="text-link" to="/conflicts">
										{t("common.countOpenConflict", {
											count: props.peer.openConflictCount,
										})}
									</Link>
								</Show>
							</dd>
						</div>
					</dl>
				</div>
			</div>
		</li>
	);
}

function LibraryProgressEntry(props: { progress: SyncPeerLibraryProgress }) {
	const { t } = useI18n();
	const behind = createMemo(() =>
		Math.max(
			0,
			props.progress.libraryHeadClock - props.progress.lastAppliedClock,
		),
	);

	return (
		<li class="flex flex-wrap items-baseline gap-x-3">
			<span class="min-w-0 break-words">{props.progress.libraryName}</span>
			<span class="whitespace-nowrap tabular-nums">
				{`${props.progress.lastAppliedClock} / ${props.progress.libraryHeadClock}`}
			</span>
			<span class="muted tabular-nums">
				{behind() === 0
					? t("spokes.upToDate")
					: t("spokes.countBehind", { count: behind() })}
			</span>
			<span class="muted">
				{t("spokes.synced")}{" "}
				<Timestamp
					fallback={t("spokes.never")}
					value={props.progress.lastSyncAt}
				/>
			</span>
		</li>
	);
}
