import ChevronDown from "@lucide/solid/icons/chevron-down";
import ChevronUp from "@lucide/solid/icons/chevron-up";
import RotateCcw from "@lucide/solid/icons/rotate-ccw";
import Search from "@lucide/solid/icons/search";
import WandSparkles from "@lucide/solid/icons/wand-sparkles";
import { createMemo, createUniqueId, For, Show } from "solid-js";
import { useI18n } from "../../../i18n";
import type { MergeBulkActionKind, SyncMergePlanResponse } from "../../../sync";
import {
	bulkActionGroups,
	tierFilterLabels,
	tierFilterOrder,
} from "./merge-plan-labels";
import {
	bulkActionCount,
	MergeTierFilter,
	unresolvedConflictCount,
} from "./merge-plan-model";

/** Decides many items at once, walks the conflicts, and narrows the preview. */
export function MergeToolbar(props: {
	plan: SyncMergePlanResponse;
	busy: boolean;
	tier: MergeTierFilter;
	query: string;
	onTierChange: (tier: MergeTierFilter) => void;
	onQueryChange: (query: string) => void;
	onBulk: (kind: MergeBulkActionKind) => void;
	onClearResolutions: () => void;
	onStepConflict: (step: 1 | -1) => void;
}) {
	const { t } = useI18n();
	const id = createUniqueId();
	const menuId = `${id}-wand`;
	const anchorName = `--${id.replace(/\W/gu, "-")}-wand`;
	const progress = () =>
		t("syncPlan.resolvedOfTotal", {
			resolved: props.plan.summary.resolvedConflictCount,
			total: props.plan.summary.hardConflictCount,
		});
	const settled = createMemo(() => unresolvedConflictCount(props.plan) === 0);
	const tierCount = (tier: MergeTierFilter) => {
		const { summary } = props.plan;
		switch (tier) {
			case MergeTierFilter.All:
				return (
					summary.hardConflictCount +
					summary.suggestedCount +
					summary.autoResolvedCount
				);
			case MergeTierFilter.HardConflict:
				return summary.hardConflictCount;
			case MergeTierFilter.Suggested:
				return summary.suggestedCount;
			case MergeTierFilter.AutoResolved:
				return summary.autoResolvedCount;
		}
	};

	return (
		<section
			aria-label={t("syncPlan.reviewTools")}
			class="top-0 z-10 space-y-2 rounded-field border border-hairline bg-surface-subtle p-2 @min-[40rem]/page:sticky"
		>
			<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
				<button
					class="btn btn-sm"
					disabled={props.busy}
					popovertarget={menuId}
					style={{ "anchor-name": anchorName }}
					type="button"
				>
					<WandSparkles aria-hidden="true" class="size-4" />
					{t("syncPlan.magicWand")}
				</button>
				<div
					class="dropdown w-76 max-w-[calc(100vw-1rem)] rounded-box border border-hairline bg-surface-raised p-1.5 shadow-popover"
					id={menuId}
					popover="auto"
					style={{ "position-anchor": anchorName }}
				>
					<For each={bulkActionGroups}>
						{(group) => (
							<div>
								<p aria-hidden="true" class="muted px-2 pt-1.5 text-xs">
									{t(group.title)}
								</p>
								<ul aria-label={t(group.title)}>
									<For each={group.actions}>
										{(action) => {
											const count = createMemo(() =>
												bulkActionCount(props.plan.items, action.kind),
											);
											return (
												<li>
													<button
														class="btn btn-ghost btn-sm h-auto min-h-8 w-full justify-between py-1 text-left"
														disabled={props.busy || count() === 0}
														onClick={() => props.onBulk(action.kind)}
														popovertarget={menuId}
														popovertargetaction="hide"
														type="button"
													>
														{t(action.label)}
														<span class="muted tabular-nums">
															{String(count())}
														</span>
													</button>
												</li>
											);
										}}
									</For>
								</ul>
							</div>
						)}
					</For>
					<div class="mt-1.5 border-hairline border-t pt-1.5">
						<button
							class="btn btn-ghost btn-sm h-auto min-h-8 w-full justify-start py-1 text-left"
							disabled={props.busy}
							onClick={() => props.onClearResolutions()}
							popovertarget={menuId}
							popovertargetaction="hide"
							type="button"
						>
							<RotateCcw aria-hidden="true" class="size-4" />
							{t("syncPlan.resetAll")}
						</button>
					</div>
				</div>
				<Show when={props.plan.summary.hardConflictCount > 0}>
					<div class="flex min-w-0 flex-wrap items-center gap-2">
						<progress
							aria-label={t("syncPlan.conflictProgress")}
							class={[
								"progress w-20",
								settled() ? "progress-success" : "progress-error",
							]}
							max={props.plan.summary.hardConflictCount}
							value={props.plan.summary.resolvedConflictCount}
						/>
						<span
							aria-live="polite"
							class="muted text-[0.8125rem] tabular-nums"
						>
							{progress()}
						</span>
						<div class="join">
							<button
								aria-label={t("syncPlan.previousConflict")}
								class="btn btn-sm btn-square join-item"
								disabled={settled()}
								onClick={() => props.onStepConflict(-1)}
								title={t("syncPlan.previousConflict")}
								type="button"
							>
								<ChevronUp aria-hidden="true" class="size-4" />
							</button>
							<button
								aria-label={t("syncPlan.nextConflict")}
								class="btn btn-sm btn-square join-item"
								disabled={settled()}
								onClick={() => props.onStepConflict(1)}
								title={t("syncPlan.nextConflict")}
								type="button"
							>
								<ChevronDown aria-hidden="true" class="size-4" />
							</button>
						</div>
					</div>
				</Show>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<fieldset class="flex flex-wrap gap-1">
					<legend class="sr-only">{t("syncPlan.filterByTier")}</legend>
					<For each={tierFilterOrder}>
						{(tier) => (
							<button
								aria-pressed={props.tier === tier ? "true" : "false"}
								class={[
									"btn btn-sm",
									props.tier === tier ? "btn-primary" : "btn-ghost",
								]}
								onClick={() => props.onTierChange(tier)}
								type="button"
							>
								{t(tierFilterLabels[tier])}
								<span class="tabular-nums opacity-80">
									{String(tierCount(tier))}
								</span>
							</button>
						)}
					</For>
				</fieldset>
				<search class="min-w-48 flex-1">
					<label class="input input-sm w-full">
						<Search aria-hidden="true" class="size-4 flex-none opacity-60" />
						<span class="sr-only">{t("syncPlan.searchPreview")}</span>
						<input
							autocomplete="off"
							onInput={(event) =>
								props.onQueryChange(event.currentTarget.value)
							}
							placeholder={t("syncPlan.searchPreviewHint")}
							spellcheck="false"
							type="search"
							value={props.query}
						/>
					</label>
				</search>
			</div>
		</section>
	);
}
