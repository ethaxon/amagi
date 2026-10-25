import { createSignal, For, onSettled, Show } from "solid-js";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { type SimpleMessageKey, useI18n } from "../../../i18n";
import type { RebuildMappingsResult } from "../../../sync";
import { syncErrorLabel } from "./merge-plan-labels";

const summaryRows: ReadonlyArray<{
	key: keyof RebuildMappingsResult["summary"];
	label: SimpleMessageKey;
}> = [
	{ key: "preservedMappings", label: "sync.linksKept" },
	{ key: "createdMappings", label: "sync.linksAdded" },
	{ key: "prunedMappings", label: "sync.staleLinksRemoved" },
	{ key: "unmatchedServerNodes", label: "sync.unmatchedInTheLibrary" },
	{ key: "unmatchedLocalNodes", label: "sync.unmatchedInThisBrowser" },
];

/** Contents of the rebuild dialog: a dry run as it opens, then an explicit apply. */
export function RebuildMappings(props: {
	/** Rejects with what to show; the host owns everything after a real run. */
	onRebuild: (dryRun: boolean) => Promise<RebuildMappingsResult>;
	onCancel: () => void;
}) {
	const { t } = useI18n();
	const [plan, setPlan] = createSignal<RebuildMappingsResult | null>(null);
	const [running, setRunning] = createSignal(true);
	const [error, setError] = createSignal<{ cause: unknown } | null>(null);

	const settle = async (run: Promise<RebuildMappingsResult>) => {
		try {
			const result = await run;
			if (result.dryRun) {
				setPlan(result);
			}
		} catch (cause) {
			setError({ cause });
		} finally {
			setRunning(false);
		}
	};
	const start = (dryRun: boolean) => {
		setError(null);
		setRunning(true);
		void settle(props.onRebuild(dryRun));
	};

	onSettled(() => {
		void settle(props.onRebuild(true));
	});

	return (
		<div class="space-y-4">
			<p class="muted">{t("sync.matchesBookmarksBrowserLibraryAgain")}</p>
			<Show when={plan()}>
				{(current) => (
					<section aria-label={t("sync.expectedChanges")}>
						<h3 class="section-title break-words">
							{t("sync.libraryName", { name: current().libraryName })}
						</h3>
						<dl class="mt-2 space-y-1">
							<For each={summaryRows}>
								{(row) => (
									<div class="flex items-baseline justify-between gap-4">
										<dt class="muted">{t(row.label)}</dt>
										<dd
											class={[
												"tabular-nums",
												{ "font-semibold": current().summary[row.key] > 0 },
											]}
										>
											{current().summary[row.key]}
										</dd>
									</div>
								)}
							</For>
						</dl>
					</section>
				)}
			</Show>
			<Show when={running() && plan() === null}>
				<p class="muted" role="status">
					{t("sync.checkingWhichBookmarksMatch")}
				</p>
			</Show>
			<Show when={error()}>
				{(failure) => (
					<Notice
						title={
							plan() === null
								? t("sync.checkCouldNotMade")
								: t("sync.theMappingsWereNotRebuilt")
						}
						tone={NoticeTone.Error}
					>
						{syncErrorLabel(failure().cause, t)}
					</Notice>
				)}
			</Show>
			<div class="grid gap-2 @min-[22rem]/dialog:flex @min-[22rem]/dialog:justify-end">
				<button class="btn" onClick={() => props.onCancel()} type="button">
					{t("common.cancel")}
				</button>
				<Show
					fallback={
						<button
							class="btn btn-primary"
							disabled={running()}
							onClick={() => start(true)}
							type="button"
						>
							{t("sync.checkAgain")}
						</button>
					}
					when={plan()}
				>
					<button
						class="btn btn-primary"
						disabled={running()}
						onClick={() => start(false)}
						type="button"
					>
						{t("sync.rebuildMappings")}
					</button>
				</Show>
			</div>
		</div>
	);
}
