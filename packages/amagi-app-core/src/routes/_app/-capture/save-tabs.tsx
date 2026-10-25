import type { JSX } from "@solidjs/web";
import { useQuery } from "@tanstack/solid-query";
import {
	createMemo,
	createSignal,
	For,
	Match,
	Show,
	Switch,
	untrack,
} from "solid-js";
import {
	type AppCoreBatchCreateNodesInput,
	BATCH_CREATE_NODES_LIMIT,
} from "../../../api-client";
import type {
	AppCoreCapturedPage,
	AppCoreTabCaptureClient,
} from "../../../capture";
import { Field } from "../../../components/ui/field";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { useI18n } from "../../../i18n";
import { urlHost } from "../libraries/-tree-model";
import { sessionFolderTitle } from "./capture-model";

/** Contents of the dialog that saves what is open in this window. */
export function SaveTabs(props: {
	tabCapture: AppCoreTabCaptureClient;
	/** Where they go; null until that is known. */
	folderId: string | null;
	/** Chooses `folderId`. */
	target: JSX.Element;
	/** Rejects with what to show. */
	onSave: (input: AppCoreBatchCreateNodesInput) => Promise<unknown>;
}) {
	const { t } = useI18n();
	const [skipped, setSkipped] = createSignal<ReadonlySet<number>>(new Set());
	const [folderTitle, setFolderTitle] = createSignal(
		untrack(() => sessionFolderTitle(Temporal.Now.plainDateISO(), t)),
	);
	const [skipDuplicates, setSkipDuplicates] = createSignal(true);
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);

	const tabsQuery = useQuery(() => {
		const { tabCapture } = props;
		return {
			queryKey: ["app-core", "window-tabs"] as const,
			queryFn: () => tabCapture.listWindowTabs(),
			staleTime: 0,
			gcTime: 0,
		};
	});
	const tabs = createMemo<AppCoreCapturedPage[]>(() =>
		tabsQuery.isSuccess
			? (tabsQuery.data ?? []).map((tab) => ({ ...tab }))
			: [],
	);
	// Two tabs can show the same page, so a tab is known by its position.
	const chosen = createMemo(() =>
		tabs().filter((_, index) => !skipped().has(index)),
	);

	const save = async (parentId: string) => {
		const title = folderTitle().trim();
		setError(null);
		setBusy(true);
		try {
			await props.onSave({
				parentId,
				...(title ? { folderTitle: title } : {}),
				skipDuplicateUrls: skipDuplicates(),
				items: chosen().map((tab) => ({
					title: tab.title.trim() || urlHost(tab.url),
					url: tab.url,
				})),
			});
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Switch>
			<Match when={tabsQuery.error}>
				{(failure) => (
					<Notice
						actions={
							<button
								class="btn btn-sm"
								onClick={() => void tabsQuery.refetch()}
								type="button"
							>
								{t("common.retry")}
							</button>
						}
						title={t("capture.openTabsCouldNotRead")}
						tone={NoticeTone.Error}
					>
						{failure().message}
					</Notice>
				)}
			</Match>
			<Match when={tabsQuery.isLoading}>
				<p class="muted" role="status">
					{t("capture.readingOpenTabs")}
				</p>
			</Match>
			<Match when={tabs().length === 0}>
				<p class="muted">{t("capture.noWebPagesOpenWindow")}</p>
			</Match>
			<Match when={tabs().length > 0}>
				<form
					class="space-y-4"
					onSubmit={(event) => {
						event.preventDefault();
						const { folderId } = props;
						if (folderId) {
							void save(folderId);
						}
					}}
				>
					<fieldset class="min-w-0">
						<legend class="sr-only">{t("capture.tabsToSave")}</legend>
						<div class="mb-1 flex items-center justify-between gap-2">
							<p class="muted text-[0.8125rem] tabular-nums" aria-live="polite">
								{t("capture.countOfTotalSelected", {
									count: chosen().length,
									total: tabs().length,
								})}
							</p>
							<button
								class="btn btn-ghost btn-sm"
								onClick={() =>
									setSkipped(
										chosen().length > 0
											? new Set(tabs().map((_, index) => index))
											: new Set<number>(),
									)
								}
								type="button"
							>
								{chosen().length > 0
									? t("capture.selectNone")
									: t("capture.selectAll")}
							</button>
						</div>
						<ul class="-mx-2 max-h-56 overflow-y-auto">
							<For each={tabs()}>
								{(tab, index) => (
									<li>
										<label class="row cursor-pointer gap-3 px-2 py-1">
											<input
												checked={!skipped().has(index())}
												class="checkbox checkbox-sm flex-none"
												onChange={(event) => {
													const { checked } = event.currentTarget;
													const position = index();
													setSkipped((current) => {
														const next = new Set(current);
														if (checked) {
															next.delete(position);
														} else {
															next.add(position);
														}
														return next;
													});
												}}
												type="checkbox"
											/>
											<span class="min-w-0 flex-1">
												<span class="block truncate">
													{tab.title.trim() || urlHost(tab.url)}
												</span>
												<span class="muted block truncate font-mono text-xs">
													{urlHost(tab.url)}
												</span>
											</span>
										</label>
									</li>
								)}
							</For>
						</ul>
					</fieldset>
					{props.target}
					<Field
						for="tabs-folder-title"
						hint={t("capture.leaveEmptySaveStraightInto")}
						label={t("capture.newFolder")}
					>
						<input
							aria-describedby="tabs-folder-title-hint"
							autocomplete="off"
							class="input w-full"
							id="tabs-folder-title"
							onInput={(event) => setFolderTitle(event.currentTarget.value)}
							type="text"
							value={folderTitle()}
						/>
					</Field>
					<label class="flex w-fit items-center gap-2">
						<input
							checked={skipDuplicates()}
							class="checkbox checkbox-sm"
							onChange={(event) =>
								setSkipDuplicates(event.currentTarget.checked)
							}
							type="checkbox"
						/>
						{t("capture.skipDuplicates")}
					</label>
					<Show when={chosen().length > BATCH_CREATE_NODES_LIMIT}>
						<Notice tone={NoticeTone.Warning}>
							{t("capture.upLimitTabsCanSaved", {
								limit: BATCH_CREATE_NODES_LIMIT,
							})}
						</Notice>
					</Show>
					<Show when={error()}>
						{(message) => (
							<Notice
								title={t("capture.theTabsWereNotSaved")}
								tone={NoticeTone.Error}
							>
								{message()}
							</Notice>
						)}
					</Show>
					<button
						class="btn btn-primary"
						disabled={
							busy() ||
							!props.folderId ||
							chosen().length === 0 ||
							chosen().length > BATCH_CREATE_NODES_LIMIT
						}
						type="submit"
					>
						{busy()
							? t("common.saving")
							: t("capture.saveCountTab", { count: chosen().length })}
					</button>
				</form>
			</Match>
		</Switch>
	);
}
