import FolderInput from "@lucide/solid/icons/folder-input";
import { createUniqueId, For, Show } from "solid-js";
import { IconTile, IconTileTone } from "../../../components/ui/icon-tile";
import { useI18n } from "../../../i18n";
import {
	type WrapperRootDecision,
	WrapperRootResolution,
	type WrapperRootSuggestionView,
} from "../../../sync";
import { percent, wrapperDecisions } from "./merge-plan-labels";

/** Asks what to do with a folder that was put around the linked bookmarks. */
export function WrapperRootCard(props: {
	suggestion: WrapperRootSuggestionView;
	busy: boolean;
	onDecide: (decision: WrapperRootDecision) => void;
	onReset: () => void;
}) {
	const { t } = useI18n();
	const titleId = createUniqueId();
	return (
		<section
			aria-labelledby={titleId}
			class="rounded-field border border-warning/40 bg-wash-brass p-4"
		>
			<div class="flex items-start gap-3">
				<IconTile tone={IconTileTone.Brass}>
					<FolderInput />
				</IconTile>
				<div class="min-w-0 flex-1 break-words">
					<h3 class="section-title" id={titleId}>
						{t("syncPlan.wrapperTitle", {
							title: props.suggestion.wrapperTitle,
						})}
					</h3>
					<p class="mt-0.5 max-w-2xl text-[0.8125rem]">
						{t("syncPlan.wrapperExplanation", {
							title: props.suggestion.wrapperTitle,
							count: props.suggestion.coveredNodeCount,
							percent: percent(props.suggestion.coverageRatio),
						})}
					</p>
				</div>
			</div>
			<ul class="mt-3 grid gap-3 @min-[52rem]/page:grid-cols-3">
				<For each={wrapperDecisions}>
					{(decision) => (
						<li class="flex flex-col gap-1.5">
							<button
								aria-describedby={`${titleId}-${decision.value}`}
								aria-pressed={
									props.suggestion.resolution === decision.value
										? "true"
										: "false"
								}
								class={[
									"btn btn-sm h-auto min-h-8 w-full py-1.5",
									{
										"btn-primary":
											props.suggestion.resolution === decision.value,
									},
								]}
								disabled={props.busy}
								onClick={() => props.onDecide(decision.value)}
								type="button"
							>
								{t(decision.label)}
							</button>
							<p
								class="muted text-[0.8125rem]"
								id={`${titleId}-${decision.value}`}
							>
								{t(decision.hint)}
							</p>
						</li>
					)}
				</For>
			</ul>
			<Show
				when={props.suggestion.resolution !== WrapperRootResolution.Pending}
			>
				<button
					class="btn btn-ghost btn-sm mt-3"
					disabled={props.busy}
					onClick={() => props.onReset()}
					type="button"
				>
					{t("syncPlan.resetDecision")}
				</button>
			</Show>
		</section>
	);
}
