import { createSignal, createUniqueId, For, Show, untrack } from "solid-js";
import { Field } from "../../../components/ui/field";
import { useI18n } from "../../../i18n";
import {
	MergeItemDecision,
	type MergeItemStateView,
	type MergePlanItemView,
	type SyncItemResolutionInput,
} from "../../../sync";
import { normalizeUrlInput } from "../libraries/-tree-model";
import { isChangedField, MergeSide } from "./merge-plan-model";

const versions = [
	{ label: "syncPlan.lastSynced", state: "baseState", side: null },
	{ label: "sync.thisBrowser", state: "localState", side: MergeSide.Local },
	{ label: "syncPlan.cloud", state: "remoteState", side: MergeSide.Remote },
] as const;

const fields = [
	{ label: "common.title", field: "title" },
	{ label: "common.address", field: "url" },
	{ label: "common.folder", field: "parentPath" },
] as const;

/** An item as both sides last had it, as this browser has it, and as the cloud does. */
export function ThreeWayComparison(props: { item: MergePlanItemView }) {
	const { t } = useI18n();
	return (
		<ul
			aria-label={t("syncPlan.versionsOf", {
				title: props.item.mergedTitle || t("syncPlan.untitled"),
			})}
			class="mt-3 grid gap-2 text-[0.8125rem] @min-[40rem]/page:grid-cols-3"
		>
			<For each={versions}>
				{(version) => (
					<li
						aria-label={t(version.label)}
						class="min-w-0 rounded-field border border-hairline bg-surface p-2.5"
					>
						<p class="muted text-xs">{t(version.label)}</p>
						<Show
							fallback={<p class="muted">{t("syncPlan.notPresent")}</p>}
							when={props.item[version.state]}
						>
							{(state) => (
								<dl class="mt-1 space-y-1">
									<For each={fields}>
										{(entry) => {
											const changed = () =>
												version.side !== null &&
												isChangedField(props.item, version.side, entry.field);
											return (
												<Show
													when={
														entry.field !== "url" ||
														props.item.nodeType === "bookmark"
													}
												>
													<div data-changed={changed() ? "true" : undefined}>
														<dt class="sr-only">{t(entry.label)}</dt>
														<dd
															class={[
																"break-words",
																{ "break-all": entry.field === "url" },
															]}
														>
															<Show
																fallback={
																	<FieldValue
																		field={entry.field}
																		state={state()}
																	/>
																}
																when={changed()}
															>
																<mark class="rounded-selector bg-wash-brass box-decoration-clone px-1 font-semibold text-ink ring-1 ring-warning/50">
																	<FieldValue
																		field={entry.field}
																		state={state()}
																	/>
																</mark>
																<span class="sr-only">
																	{t("syncPlan.changedValue")}
																</span>
															</Show>
														</dd>
													</div>
												</Show>
											);
										}}
									</For>
								</dl>
							)}
						</Show>
					</li>
				)}
			</For>
		</ul>
	);
}

function FieldValue(props: {
	state: MergeItemStateView;
	field: keyof MergeItemStateView;
}) {
	const { t } = useI18n();
	return (
		<Show
			fallback={
				props.state[props.field] ||
				(props.field === "title" ? t("syncPlan.untitled") : "—")
			}
			when={props.field === "parentPath"}
		>
			{props.state.parentPath
				? t("syncPlan.inFolder", { folder: props.state.parentPath })
				: t("syncPlan.inLinkedFolder")}
		</Show>
	);
}

/** Asks for the outcome itself instead of one of the sides. */
export function CustomEditForm(props: {
	item: MergePlanItemView;
	busy: boolean;
	/** Resolves to whether the decision was saved. */
	onSubmit: (resolution: SyncItemResolutionInput) => Promise<boolean>;
	onClose: () => void;
}) {
	const { t } = useI18n();
	const id = createUniqueId();
	const [title, setTitle] = createSignal(untrack(() => props.item.mergedTitle));
	const [url, setUrl] = createSignal(untrack(() => props.item.mergedUrl ?? ""));
	const [submitted, setSubmitted] = createSignal(false);
	const isBookmark = () => props.item.nodeType === "bookmark";
	const titleError = () =>
		title().trim() ? null : t("syncPlan.customTitleRequired");
	// An address one side already has is kept as it is, whatever its form.
	const finalUrl = () => {
		const entered = url().trim();
		return entered !== "" && entered === props.item.mergedUrl?.trim()
			? entered
			: normalizeUrlInput(entered);
	};
	const urlError = () =>
		isBookmark() && finalUrl() === null
			? t("common.enterWebAddressSuchExample")
			: null;

	return (
		<form
			aria-label={t("syncPlan.customEditOf", { title: props.item.mergedTitle })}
			class="mt-3 rounded-field border border-hairline bg-surface p-3"
			novalidate
			onKeyDown={(event) => {
				if (event.key === "Escape") {
					event.stopPropagation();
					props.onClose();
				}
			}}
			onSubmit={async (event) => {
				event.preventDefault();
				setSubmitted(true);
				if (titleError() || urlError()) {
					return;
				}
				const saved = await props.onSubmit({
					itemId: props.item.itemId,
					decision: MergeItemDecision.CustomEdit,
					customTitle: title().trim(),
					customUrl: isBookmark() ? finalUrl() : null,
				});
				if (saved) {
					props.onClose();
				}
			}}
		>
			<div class="grid gap-3 @min-[40rem]/page:grid-cols-2">
				<Field
					error={submitted() ? titleError() : null}
					for={`${id}-title`}
					label={t("syncPlan.customTitle")}
				>
					<input
						aria-describedby={
							submitted() && titleError() ? `${id}-title-error` : undefined
						}
						aria-invalid={submitted() && titleError() ? "true" : "false"}
						autocomplete="off"
						class="input input-sm w-full"
						id={`${id}-title`}
						onInput={(event) => setTitle(event.currentTarget.value)}
						type="text"
						value={title()}
					/>
				</Field>
				<Show when={isBookmark()}>
					<Field
						error={submitted() ? urlError() : null}
						for={`${id}-url`}
						label={t("syncPlan.customUrl")}
					>
						<input
							aria-describedby={
								submitted() && urlError() ? `${id}-url-error` : undefined
							}
							aria-invalid={submitted() && urlError() ? "true" : "false"}
							autocomplete="off"
							class="input input-sm w-full font-mono"
							id={`${id}-url`}
							onInput={(event) => setUrl(event.currentTarget.value)}
							spellcheck="false"
							type="text"
							value={url()}
						/>
					</Field>
				</Show>
			</div>
			<div class="mt-3 flex gap-2">
				<button
					class="btn btn-primary btn-sm"
					disabled={props.busy}
					type="submit"
				>
					{t("syncPlan.customSave")}
				</button>
				<button
					class="btn btn-ghost btn-sm"
					onClick={() => props.onClose()}
					type="button"
				>
					{t("common.cancel")}
				</button>
			</div>
		</form>
	);
}
