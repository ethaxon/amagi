import { createMemo, For, Match, Switch } from "solid-js";
import type { AppCoreAuditEventView } from "../../api-client";
import {
	AppCoreBatchActionType,
	AppCoreExternalImportFormat,
} from "../../api-client";
import { Notice, NoticeTone } from "../../components/ui/notice";
import { RecordDetails } from "../../components/ui/record-details";
import { Timestamp } from "../../components/ui/timestamp";
import { type SimpleMessageKey, type Translate, useI18n } from "../../i18n";
import { formatPeerLabel } from "./-peer-labels";

/** The event types worth filtering by. The server may send others. */
export const ActivityType = {
	SyncApplied: "sync.apply",
	ConflictResolved: "sync.conflict.resolved",
	MappingsRebuilt: "sync.mapping.rebuild",
	MetaUpdated: "bookmark.meta.update",
	MetaEnriched: "bookmark.meta.enriched",
	HtmlImported: "bookmark.html.import",
	HtmlExported: "bookmark.html.export",
	ExternalImported: "bookmark.external.import",
	BatchCreated: "bookmark.batch.create",
	BatchUpdated: "bookmark.batch.update",
	DuplicatesMerged: "bookmark.duplicates.merge",
	LibraryUpdated: "library.updated",
	LibraryDeleted: "library.deleted",
	SyncProfileDeleted: "sync.profile.deleted",
} as const;

export type ActivityType = (typeof ActivityType)[keyof typeof ActivityType];

const activityTypeLabels: Record<ActivityType, SimpleMessageKey> = {
	[ActivityType.SyncApplied]: "spokes.syncApplied",
	[ActivityType.ConflictResolved]: "spokes.conflictResolved",
	[ActivityType.MappingsRebuilt]: "spokes.mappingsRebuilt",
	[ActivityType.MetaUpdated]: "spokes.bookmarkMetadataUpdated",
	[ActivityType.MetaEnriched]: "spokes.pageInfoFetched",
	[ActivityType.HtmlExported]: "spokes.htmlExported",
	[ActivityType.HtmlImported]: "spokes.htmlImported",
	[ActivityType.ExternalImported]: "spokes.bookmarksImported",
	[ActivityType.BatchCreated]: "spokes.bookmarksSavedTogether",
	[ActivityType.BatchUpdated]: "spokes.itemsChangedTogether",
	[ActivityType.DuplicatesMerged]: "common.duplicatesMerged",
	[ActivityType.LibraryUpdated]: "spokes.libraryRenamed",
	[ActivityType.LibraryDeleted]: "spokes.libraryDeleted",
	[ActivityType.SyncProfileDeleted]: "spokes.syncProfileDeleted",
};

export const activityTypes = Object.values(ActivityType);

const eventLabels: Record<string, SimpleMessageKey> = {
	...activityTypeLabels,
	"sync.conflict.resolve": "spokes.conflictResolved",
	"auth.oidc.start": "spokes.signInStarted",
	"auth.oidc.callback.succeeded": "common.signedIn",
	"auth.oidc.callback.failed": "spokes.signInFailed",
	"auth.oidc.refresh.succeeded": "spokes.sessionRefreshed",
	"auth.oidc.refresh.failed": "spokes.sessionRefreshFailed",
	"auth.oidc.account_binding.created": "spokes.accountLinked",
	"auth.oidc.account_binding.reused": "spokes.accountRecognized",
	"auth.principal.resolved": "spokes.identityConfirmed",
	"webauthn.registered": "spokes.passkeyRegistered",
	"webauthn.credential.deleted": "spokes.passkeyDeleted",
	"webauthn.step_up.started": "spokes.passkeyCheckStarted",
	"webauthn.step_up.succeeded": "spokes.passkeyConfirmed",
	"webauthn.step_up.failed": "spokes.passkeyCheckFailed",
	"totp.registered": "spokes.totpRegistered",
	"totp.disabled": "spokes.totpDisabled",
	"totp.recovery_codes.regenerated": "spokes.totpRecoveryRegenerated",
	"totp.step_up.succeeded": "spokes.totpConfirmed",
	"totp.step_up.failed": "spokes.totpCheckFailed",
	"vault.library.created": "spokes.vaultCreated",
	"vault.step_up.started": "spokes.vaultUnlockStarted",
	"vault.unlock.succeeded": "spokes.vaultUnlocked",
	"vault.unlock.failed": "spokes.vaultUnlockFailed",
	"vault.locked": "spokes.vaultLocked",
};

const batchActionLabels = {
	[AppCoreBatchActionType.Move]: "spokes.countItemMoved",
	[AppCoreBatchActionType.Delete]: "spokes.countItemDeleted",
	[AppCoreBatchActionType.Restore]: "spokes.countItemRestored",
	[AppCoreBatchActionType.AddTags]: "spokes.countItemGivenTags",
	[AppCoreBatchActionType.RemoveTags]: "spokes.countItemStrippedOfTags",
	[AppCoreBatchActionType.SetStarred]: "spokes.countItemStarredOrUnstarred",
} as const;

const importFormatLabels = {
	[AppCoreExternalImportFormat.RaindropCsv]: "libraries.formatRaindropCsv",
	[AppCoreExternalImportFormat.RaindropJson]: "libraries.formatRaindropJson",
	[AppCoreExternalImportFormat.PinboardJson]: "libraries.formatPinboardJson",
	[AppCoreExternalImportFormat.PocketJson]: "libraries.formatPocketJson",
} as const;

const enrichedFields = [
	["updatedPageTitle", "spokes.pageTitle"],
	["updatedDescription", "spokes.notes"],
	["updatedCanonicalUrl", "spokes.canonicalAddress"],
	["updatedFavicon", "spokes.icon"],
] as const;

/** What was recorded about this account, newest first. */
export function RecentActivity(props: {
	events: readonly AppCoreAuditEventView[];
	type: ActivityType | null;
	loading: boolean;
	/** A different answer is on its way; what is shown belongs to the last one. */
	updating: boolean;
	error: string | null;
	onTypeChange: (type: ActivityType | null) => void;
	onRetry: () => void;
}) {
	const { t } = useI18n();
	return (
		<section
			aria-label={t("spokes.recentActivity")}
			class="surface mx-4 mb-6 p-4 @min-[40rem]/page:mx-6 @min-[40rem]/page:p-5"
		>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<h2 class="section-title">{t("spokes.recentActivity")}</h2>
				<label class="sr-only" for="activity-type">
					{t("spokes.showActivity")}
				</label>
				<select
					class="select select-sm w-full @min-[30rem]/page:w-60"
					id="activity-type"
					onChange={(event) => {
						const value = event.currentTarget.value;
						props.onTypeChange(
							activityTypes.find((type) => type === value) ?? null,
						);
					}}
					value={props.type ?? ""}
				>
					<option value="">{t("spokes.allActivity")}</option>
					<For each={activityTypes}>
						{(type) => (
							<option value={type}>{t(activityTypeLabels[type])}</option>
						)}
					</For>
				</select>
			</div>
			<div
				aria-busy={props.updating ? "true" : "false"}
				class={["mt-3", { "opacity-60": props.updating }]}
			>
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
								title={t("spokes.recentActivityCouldNotLoaded")}
								tone={NoticeTone.Error}
							>
								{message()}
							</Notice>
						)}
					</Match>
					<Match when={props.loading}>
						<p class="muted" role="status">
							{t("spokes.loadingRecentActivity")}
						</p>
					</Match>
					<Match when={props.events.length === 0}>
						<p class="muted">
							{props.type
								? t("spokes.nothingKindBeenRecorded")
								: t("spokes.noActivityYetSyncsImports")}
						</p>
					</Match>
					<Match when={props.events.length > 0}>
						<ul class="space-y-4">
							<For each={props.events} keyed={(event) => event.id}>
								{(event) => <ActivityEntry event={event()} />}
							</For>
						</ul>
					</Match>
				</Switch>
			</div>
		</section>
	);
}

function ActivityEntry(props: { event: AppCoreAuditEventView }) {
	const { t } = useI18n();
	const context = createMemo(() => {
		const { libraryName, browserFamily, resolvedNameSnapshot } = props.event;
		const source = formatPeerLabel(resolvedNameSnapshot, browserFamily);
		return libraryName && source
			? t("common.libraryFromSource", { library: libraryName, source })
			: libraryName || source || "";
	});

	return (
		<li>
			<div class="flex flex-wrap items-baseline justify-between gap-x-4">
				<h3 class="break-words font-semibold">
					{eventLabel(props.event.eventType, t)}
				</h3>
				<span class="muted text-xs">
					<Timestamp fallback="" value={props.event.createdAt} />
				</span>
			</div>
			<p class="break-words text-[0.8125rem] empty:hidden">
				{eventSummary(props.event, t)}
			</p>
			<p class="muted break-words text-[0.8125rem] empty:hidden">{context()}</p>
			<RecordDetails value={props.event.payload} />
		</li>
	);
}

/** One line of what an event's payload says, where that is worth reading. */
function eventSummary(event: AppCoreAuditEventView, t: Translate): string {
	const { payload } = event;
	switch (event.eventType) {
		case ActivityType.BatchUpdated: {
			const { action, affectedCount: count } = payload;
			const done =
				typeof action === "string"
					? (Object.entries(batchActionLabels).find(
							([key]) => key === action,
						)?.[1] ?? null)
					: null;
			return typeof count === "number" && done ? t(done, { count }) : "";
		}
		case ActivityType.MetaEnriched: {
			const flags = enrichedFields.filter(
				([flag]) => typeof payload[flag] === "boolean",
			);
			const updated = flags
				.filter(([flag]) => payload[flag] === true)
				.map(([, name]) => t(name));
			return updated.length > 0
				? t("spokes.updatedFields", {
						fields: updated.join(t("common.listSeparator")),
					})
				: flags.length > 0
					? t("spokes.nothingNewWasFound")
					: "";
		}
		case ActivityType.DuplicatesMerged: {
			const { removedCount: count } = payload;
			return typeof count === "number"
				? t(
						payload.mergeMeta === true
							? "spokes.copiesRemovedWithMeta"
							: "spokes.copiesRemoved",
						{ count },
					)
				: "";
		}
		case ActivityType.ExternalImported: {
			const { format, bookmarksCreated: count } = payload;
			const label =
				typeof format === "string"
					? (Object.entries(importFormatLabels).find(
							([key]) => key === format,
						)?.[1] ?? null)
					: null;
			if (!label) {
				return "";
			}
			return typeof count === "number"
				? t("spokes.fromFormatCountBookmarkAdded", {
						format: t(label),
						count,
					})
				: t("spokes.fromFormat", { format: t(label) });
		}
		case ActivityType.LibraryUpdated:
		case ActivityType.LibraryDeleted:
			return payload.kind === "vault" ? t("spokes.aVaultLibrary") : "";
		case ActivityType.SyncProfileDeleted:
			return typeof payload.name === "string" ? payload.name : "";
		default:
			return "";
	}
}

/** The server adds event types independently, so unknown ones stay readable. */
function eventLabel(eventType: string, t: Translate): string {
	const words = eventType.replace(/[._]+/g, " ").trim();
	const label = eventLabels[eventType];
	if (label) {
		return t(label);
	}
	return words
		? words.charAt(0).toUpperCase() + words.slice(1)
		: t("spokes.event");
}
