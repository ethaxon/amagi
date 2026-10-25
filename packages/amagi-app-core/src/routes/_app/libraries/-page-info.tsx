import { createMemo, createSignal, Match, Show, Switch } from "solid-js";
import type {
	AppCoreBookmarkNodeView,
	AppCoreEnrichNodeResponse,
} from "../../../api-client";
import { AppCoreEnrichmentErrorCode, apiErrorCode } from "../../../api-client";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { type SimpleMessageKey, type Translate, useI18n } from "../../../i18n";

/** How a request for a page's own title, description, and icon ended. */
export type PageLookup =
	| {
			nodeId: string;
			status: "fetched";
			response: AppCoreEnrichNodeResponse;
	  }
	| { nodeId: string; status: "failed"; error: unknown };

const VAULT_NOTE = "libraries.externalPageLookupDisabledVault";

const iconErrors: Record<string, SimpleMessageKey> = {
	unsupported_content_type: "libraries.notSupportedImage",
	fetch_failed: "libraries.itCouldNotBeFetched",
	too_large: "libraries.itIsTooLarge",
	url_blocked: "libraries.itsAddressIsNotAllowed",
};

/** What a bookmark's page says about itself, asked for only on request. */
export function PageInfo(props: {
	node: AppCoreBookmarkNodeView;
	inVault: boolean;
	lookup: PageLookup | null;
	/** Why nothing can be fetched now, or `null`. */
	blockedBy: string | null;
	busy: boolean;
	fetching: boolean;
	hasNotes: boolean;
	titleInUse: string;
	onFetch: (options: { overwriteDescription: boolean }) => void;
	onUseTitle: (title: string) => void;
}) {
	const { t } = useI18n();
	const nodeId = createMemo(() => props.node.id);
	const [overwrite, setOverwrite] = createSignal(() => {
		nodeId();
		return false;
	});
	const pageTitle = createMemo(() => props.node.meta?.pageTitle ?? null);
	const canonicalUrl = createMemo(() => props.node.meta?.canonicalUrl ?? null);
	const canFetch = createMemo(() => !props.inVault && !props.node.isDeleted);
	const fetched = createMemo(() =>
		props.lookup?.status === "fetched" ? props.lookup.response : null,
	);

	return (
		<section
			aria-label={t("libraries.pageInfo")}
			class="space-y-3 border-hairline border-t pt-4 text-[0.8125rem]"
		>
			<Show when={pageTitle()}>
				{(title) => (
					<div>
						<h3 class="field-label">{t("libraries.pageTitle")}</h3>
						<p class="break-words">{title()}</p>
						<Show
							when={
								!props.node.isDeleted &&
								title() !== props.node.title &&
								title() !== props.titleInUse
							}
						>
							<button
								class="btn btn-sm mt-1.5"
								onClick={() => props.onUseTitle(title())}
								type="button"
							>
								{t("libraries.useAsTitle")}
							</button>
						</Show>
					</div>
				)}
			</Show>
			<Show when={canonicalUrl()}>
				{(url) => (
					<div>
						<h3 class="field-label">{t("libraries.canonicalAddress")}</h3>
						<p class="break-all font-mono text-xs">{url()}</p>
					</div>
				)}
			</Show>
			<Show when={props.inVault}>
				<p class="muted">{t(VAULT_NOTE)}</p>
			</Show>
			<Show when={canFetch()}>
				<Show when={props.hasNotes}>
					<label class="flex w-fit items-center gap-2">
						<input
							checked={overwrite()}
							class="checkbox checkbox-xs"
							disabled={props.fetching}
							onChange={(event) => setOverwrite(event.currentTarget.checked)}
							type="checkbox"
						/>
						{t("libraries.replaceNotesPageDescription")}
					</label>
				</Show>
				<div>
					<button
						aria-describedby="page-info-hint"
						class="btn btn-sm"
						disabled={props.busy || props.fetching || props.blockedBy !== null}
						onClick={() =>
							props.onFetch({
								overwriteDescription: props.hasNotes && overwrite(),
							})
						}
						type="button"
					>
						{props.fetching
							? t("libraries.fetching")
							: t("libraries.fetchPageInfo")}
					</button>
					<p class="muted mt-1" id="page-info-hint">
						{props.blockedBy ?? t("libraries.amagiServerReadsPageS")}
					</p>
				</div>
				<Switch>
					<Match when={!props.fetching && props.lookup?.status === "failed"}>
						<Notice
							title={t("libraries.pageInfoWasNotFetched")}
							tone={NoticeTone.Error}
						>
							{lookupError(
								props.lookup?.status === "failed" ? props.lookup.error : null,
								t,
							)}
						</Notice>
					</Match>
					<Match when={!props.fetching && fetched()}>
						{(response) => (
							<>
								<p role="status">{lookupSummary(response(), t)}</p>
								<Show when={response().fetched.faviconError}>
									{(reason) => (
										<Notice tone={NoticeTone.Warning}>
											{t("libraries.pageIconNotSavedReason", {
												reason: iconErrorText(reason(), t),
											})}
										</Notice>
									)}
								</Show>
							</>
						)}
					</Match>
				</Switch>
			</Show>
		</section>
	);
}

function iconErrorText(reason: string, t: Translate): string {
	const known = iconErrors[reason];
	return known ? t(known) : reason.replace(/_+/g, " ");
}

function lookupSummary(
	{ node, fetched }: AppCoreEnrichNodeResponse,
	t: Translate,
): string {
	const { pageTitle, description, canonicalUrl } = fetched;
	if (!pageTitle && !description && !canonicalUrl) {
		return t("libraries.pageGivesNoTitleDescription");
	}
	return description && node.meta?.description !== description
		? t("libraries.pageInfoFetchedNotesWere")
		: t("libraries.pageInfoFetched");
}

function lookupError(error: unknown, t: Translate): string {
	switch (apiErrorCode(error)) {
		case AppCoreEnrichmentErrorCode.UrlBlocked:
			return t("libraries.serverOnlyLooksUpPublic");
		case AppCoreEnrichmentErrorCode.FetchFailed:
			return t("libraries.pageCouldNotReachedOr");
		case AppCoreEnrichmentErrorCode.VaultDisabled:
			return t(VAULT_NOTE);
		default:
			return error instanceof Error ? error.message : String(error);
	}
}
