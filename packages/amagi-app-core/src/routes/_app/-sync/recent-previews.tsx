import { For, Match, Switch } from "solid-js";
import type { AppCoreSyncPreviewHistoryItemView } from "../../../api-client";
import { AppCoreSyncPreviewStatus } from "../../../api-client";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { StatusText, StatusTone } from "../../../components/ui/status-text";
import { Timestamp } from "../../../components/ui/timestamp";
import { type SimpleMessageKey, useI18n } from "../../../i18n";
import { formatPeerLabel } from "../-peer-labels";

const statusLabels: Record<AppCoreSyncPreviewStatus, SimpleMessageKey> = {
	[AppCoreSyncPreviewStatus.Applied]: "sync.applied",
	[AppCoreSyncPreviewStatus.Pending]: "sync.pending",
	[AppCoreSyncPreviewStatus.Conflicted]: "sync.conflicted",
	[AppCoreSyncPreviewStatus.Expired]: "sync.expired",
};

const statusTones: Record<AppCoreSyncPreviewStatus, StatusTone> = {
	[AppCoreSyncPreviewStatus.Applied]: StatusTone.Ok,
	[AppCoreSyncPreviewStatus.Pending]: StatusTone.Idle,
	[AppCoreSyncPreviewStatus.Conflicted]: StatusTone.Error,
	[AppCoreSyncPreviewStatus.Expired]: StatusTone.Idle,
};

const countLabels: Record<
	keyof AppCoreSyncPreviewHistoryItemView["summary"],
	SimpleMessageKey
> = {
	serverToLocal: "sync.cloudToBrowser",
	localToServerAccepted: "sync.browserToCloud",
	conflicts: "common.conflicts",
};

/** What recent sync previews in any browser found, newest first. */
export function RecentPreviews(props: {
	previews: readonly AppCoreSyncPreviewHistoryItemView[];
	loading: boolean;
	error: string | null;
	onRetry: () => void;
}) {
	const { t } = useI18n();
	return (
		<section
			aria-label={t("sync.recentPreviews")}
			class="surface mx-4 mb-6 p-4 @min-[40rem]/page:mx-6 @min-[40rem]/page:p-5"
		>
			<h2 class="section-title">{t("sync.recentPreviews")}</h2>
			<div class="mt-3">
				<Switch>
					<Match when={props.error}>
						{(message) => (
							<Notice
								actions={
									<button
										class="btn btn-sm"
										onClick={() => props.onRetry()}
										type="button"
									>
										{t("common.retry")}
									</button>
								}
								title={t("sync.recentPreviewsCouldNotLoaded")}
								tone={NoticeTone.Error}
							>
								{message()}
							</Notice>
						)}
					</Match>
					<Match when={props.loading}>
						<p class="muted" role="status">
							{t("sync.loadingRecentPreviews")}
						</p>
					</Match>
					<Match when={props.previews.length === 0}>
						<p class="muted">{t("sync.noPreviewsYetPreviewSync")}</p>
					</Match>
					<Match when={props.previews.length > 0}>
						{/* Every count also carries its own label, shown where this is not. */}
						<div
							aria-hidden="true"
							class="preview-entry muted mb-2 hidden text-xs @min-[52rem]/page:grid"
						>
							<span class="preview-counts">
								<For each={Object.values(countLabels)}>
									{(label) => <span>{t(label)}</span>}
								</For>
							</span>
						</div>
						<ul class="space-y-4 @min-[52rem]/page:space-y-3">
							<For each={props.previews} keyed={(preview) => preview.id}>
								{(preview) => <PreviewEntry preview={preview()} />}
							</For>
						</ul>
					</Match>
				</Switch>
			</div>
		</section>
	);
}

function PreviewEntry(props: { preview: AppCoreSyncPreviewHistoryItemView }) {
	const { t } = useI18n();
	return (
		<li class="preview-entry">
			<div class="min-w-0">
				<p class="break-words font-semibold">{props.preview.libraryName}</p>
				<p class="muted break-words text-[0.8125rem]">
					{formatPeerLabel(
						props.preview.resolvedNameSnapshot,
						props.preview.browserFamily,
					)}
				</p>
			</div>
			<p class="preview-state text-[0.8125rem]">
				<StatusText
					label={
						statusLabels[props.preview.status]
							? t(statusLabels[props.preview.status])
							: props.preview.status
					}
					tone={statusTones[props.preview.status] ?? StatusTone.Idle}
				/>
			</p>
			<p class="preview-time muted text-[0.8125rem]">
				<Timestamp fallback="" value={props.preview.createdAt} />
			</p>
			<dl class="preview-counts">
				<For
					each={
						["serverToLocal", "localToServerAccepted", "conflicts"] as const
					}
				>
					{(key) => (
						<div class="flex flex-col-reverse">
							<dt class="muted text-xs @min-[52rem]/page:sr-only">
								{t(countLabels[key])}
							</dt>
							<dd
								class={[
									"tabular-nums leading-tight",
									{
										"font-semibold": props.preview.summary[key] > 0,
										"text-error":
											key === "conflicts" &&
											props.preview.summary.conflicts > 0,
									},
								]}
							>
								{props.preview.summary[key]}
							</dd>
						</div>
					)}
				</For>
			</dl>
		</li>
	);
}
