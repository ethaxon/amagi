import Bookmark from "@lucide/solid/icons/bookmark";
import ChevronRight from "@lucide/solid/icons/chevron-right";
import Folder from "@lucide/solid/icons/folder";
import Minus from "@lucide/solid/icons/minus";
import Pencil from "@lucide/solid/icons/pencil";
import type { JSX } from "@solidjs/web";
import {
	createEffect,
	createMemo,
	createProjection,
	createSignal,
	createStore,
	createUniqueId,
	For,
	Match,
	onCleanup,
	Show,
	Switch,
} from "solid-js";
import { useI18n } from "../../../i18n";
import {
	type LocalMergePlan,
	type LocalMergePlanItem,
	type MergeBulkActionKind,
	MergeItemDecision,
	MergeItemTier,
	type SyncItemResolutionInput,
} from "../../../sync";
import { CustomEditForm, ThreeWayComparison } from "./merge-item-detail";
import {
	evidenceLabel,
	matchReasonLabel,
	mergeActionLabels,
	mergeConflictLabels,
	mergeDecisionLabels,
	percent,
	plainDecisionOrder,
} from "./merge-plan-labels";
import {
	adjacentConflict,
	type MergePlanRow,
	MergeTierFilter,
	mergePlanRows,
	searchMergePlanRows,
	unresolvedConflictCount,
} from "./merge-plan-model";
import { MergeToolbar } from "./merge-toolbar";

const SEARCH_DEBOUNCE_MS = 150;

interface RowControls {
	folders: () => LocalMergePlanItem[];
	busy: () => boolean;
	isCurrent: (itemId: string) => boolean;
	isExpanded: (item: LocalMergePlanItem) => boolean;
	setExpanded: (itemId: string, expanded: boolean) => void;
	/** Resolves to whether the decision was saved. */
	decide: (resolution: SyncItemResolutionInput) => Promise<boolean>;
	reset: (itemId: string) => void;
}

/** A merge plan in its three tiers, the ones waiting for the reader first. */
export function MergePreviewTree(props: {
	plan: LocalMergePlan;
	busy: boolean;
	onDecide: (resolution: SyncItemResolutionInput) => Promise<boolean>;
	onReset: (itemId: string) => void;
	onBulk: (kind: MergeBulkActionKind) => void;
	onClearResolutions: () => void;
}) {
	const { t } = useI18n();
	const [tier, setTier] = createSignal<MergeTierFilter>(MergeTierFilter.All);
	const [query, setQuery] = createSignal("");
	const [debouncedQuery, setDebouncedQuery] = createSignal("");
	// `null` leaves it to the filter whether the auto-merged items are laid out.
	const [auditing, setAuditing] = createSignal<boolean | null>(null);
	const [expansion, setExpansion] = createStore<Record<string, boolean>>({});
	const [current, setCurrent] = createSignal<{ itemId: string } | null>(null);
	const autoListId = createUniqueId();
	let container: HTMLDivElement | undefined;
	let searchTimer: ReturnType<typeof setTimeout> | undefined;

	onCleanup(() => clearTimeout(searchTimer));

	const updateQuery = (next: string) => {
		const nextSearching = next.trim() !== "";
		if (nextSearching !== (query().trim() !== "")) {
			setAuditing(null);
		}
		setQuery(next);
		clearTimeout(searchTimer);
		if (!nextSearching) {
			setDebouncedQuery("");
			return;
		}
		searchTimer = setTimeout(() => {
			setDebouncedQuery(next);
		}, SEARCH_DEBOUNCE_MS);
	};

	let previousCurrentId: string | null = null;
	const currentSelection = createProjection<Record<string, boolean>>(
		(draft) => {
			const next = current()?.itemId ?? null;
			if (previousCurrentId !== null && previousCurrentId !== next) {
				delete draft[previousCurrentId];
			}
			if (next !== null) {
				draft[next] = true;
			}
			previousCurrentId = next;
		},
		{},
	);

	const searching = createMemo(() => debouncedQuery().trim() !== "");
	const shows = (candidate: MergeItemTier) =>
		tier() === MergeTierFilter.All || tier() === candidate;
	const allConflicts = createMemo(() =>
		mergePlanRows(props.plan.items, MergeItemTier.HardConflict),
	);
	const allSuggestions = createMemo(() =>
		mergePlanRows(props.plan.items, MergeItemTier.Suggested),
	);
	const allAutoResolved = createMemo(() =>
		mergePlanRows(props.plan.items, MergeItemTier.AutoResolved),
	);
	const conflicts = createMemo(() =>
		shows(MergeItemTier.HardConflict)
			? searchMergePlanRows(allConflicts(), debouncedQuery())
			: [],
	);
	const suggestions = createMemo(() =>
		shows(MergeItemTier.Suggested)
			? searchMergePlanRows(allSuggestions(), debouncedQuery())
			: [],
	);
	const auditOpen = createMemo(
		() =>
			auditing() ?? (searching() || tier() === MergeTierFilter.AutoResolved),
	);
	// Can be most of a large library, so it is only laid out when asked for.
	const autoResolved = createMemo(() =>
		shows(MergeItemTier.AutoResolved) && (auditOpen() || searching())
			? searchMergePlanRows(allAutoResolved(), debouncedQuery())
			: [],
	);
	const showsAuto = createMemo(
		() =>
			shows(MergeItemTier.AutoResolved) &&
			(searching()
				? autoResolved().length > 0
				: tier() === MergeTierFilter.All ||
					props.plan.summary.autoResolvedCount > 0),
	);
	const controls: RowControls = {
		folders: createMemo(() =>
			props.plan.items.filter(
				(candidate) =>
					candidate.nodeType === "folder" &&
					candidate.localState &&
					!candidate.peerChildrenLocked &&
					candidate.action !== "pull_delete" &&
					candidate.action !== "push_delete",
			),
		),
		busy: () => props.busy,
		isCurrent: (itemId) => Boolean(currentSelection[itemId]),
		isExpanded: (item) =>
			expansion[item.itemId] ??
			(item.tier === MergeItemTier.HardConflict && item.resolution === null),
		setExpanded: (itemId, expanded) =>
			setExpansion((draft) => {
				draft[itemId] = expanded;
			}),
		decide: (resolution) => props.onDecide(resolution),
		reset: (itemId) => props.onReset(itemId),
	};
	const stepConflict = (step: 1 | -1) => {
		const target = adjacentConflict({
			rows: allConflicts(),
			currentId: current()?.itemId ?? null,
			step,
		});
		if (!target) {
			return;
		}
		const { itemId } = target.item;
		if (
			!conflicts().some((row) => row.item.itemId === itemId && !row.isContext)
		) {
			setAuditing(null);
			updateQuery("");
			setTier((shown) =>
				shown === MergeTierFilter.HardConflict ? shown : MergeTierFilter.All,
			);
		}
		controls.setExpanded(itemId, true);
		setCurrent({ itemId });
	};

	createEffect(current, (target) => {
		const row = target
			? [
					...(container?.querySelectorAll<HTMLElement>("[data-item-id]") ?? []),
				].find((element) => element.dataset.itemId === target.itemId)
			: undefined;
		row?.focus({ preventScroll: true });
		row?.scrollIntoView?.({ block: "center" });
	});

	return (
		<div
			class="form-stack"
			ref={(element) => {
				container = element;
			}}
		>
			<Show when={props.plan.items.length > 0}>
				<MergeToolbar
					busy={props.busy}
					onBulk={(kind) => props.onBulk(kind)}
					onClearResolutions={() => props.onClearResolutions()}
					onQueryChange={updateQuery}
					onStepConflict={stepConflict}
					onTierChange={(next) => {
						setAuditing(null);
						setTier(next);
					}}
					plan={props.plan}
					query={query()}
					tier={tier()}
				/>
			</Show>
			<For
				each={props.plan.items.filter((item) => item.projectedLocalUrl)}
				keyed={(item) => item.itemId}
			>
				{(item) => (
					<p class="break-all text-[0.8125rem]">
						{t("syncPlan.projectedLocalUrl", {
							original: item().mergedUrl ?? "",
							url: item().projectedLocalUrl ?? "",
						})}
					</p>
				)}
			</For>
			<Show when={props.plan.summary.excludedNodeCount}>
				{(count) => (
					<p class="muted text-sm">
						{t("syncPlan.excludedCount", { count: count() })}
					</p>
				)}
			</Show>
			<Show when={conflicts().length > 0}>
				<Tier
					count={String(props.plan.summary.hardConflictCount)}
					description={
						unresolvedConflictCount(props.plan) > 0
							? t("syncPlan.conflictsDescription")
							: t("syncPlan.conflictsSettled")
					}
					title={t("common.conflicts")}
				>
					<For each={conflicts()} keyed={(row) => row.item.itemId}>
						{(row) => <ConflictRow controls={controls} row={row()} />}
					</For>
				</Tier>
			</Show>
			<Show when={suggestions().length > 0}>
				<Tier
					count={String(props.plan.summary.suggestedCount)}
					description={t("syncPlan.suggestedDescription")}
					title={t("syncPlan.suggestedMatches")}
				>
					<For each={suggestions()} keyed={(row) => row.item.itemId}>
						{(row) => <SuggestedRow controls={controls} row={row()} />}
					</For>
				</Tier>
			</Show>
			<Show when={showsAuto()}>
				<section aria-label={t("syncPlan.autoMerged")}>
					<button
						aria-controls={autoListId}
						aria-expanded={auditOpen() ? "true" : "false"}
						class="disclosure -ml-1 flex items-center gap-1 rounded-field px-1 py-0.5 text-left"
						disabled={props.plan.summary.autoResolvedCount === 0}
						onClick={() => setAuditing(!auditOpen())}
						type="button"
					>
						<DisclosureMark open={auditOpen()} />
						<span class="muted">
							{t("syncPlan.autoMergedCount", {
								count: props.plan.summary.autoResolvedCount,
							})}
						</span>
					</button>
					<div id={autoListId}>
						<Show when={auditOpen()}>
							<ul class="mt-1">
								<For each={autoResolved()} keyed={(row) => row.item.itemId}>
									{(row) => <AutoResolvedRow controls={controls} row={row()} />}
								</For>
							</ul>
						</Show>
					</div>
				</section>
			</Show>
			<Show
				when={
					props.plan.items.length > 0 &&
					conflicts().length === 0 &&
					suggestions().length === 0 &&
					!showsAuto()
				}
			>
				<div class="flex flex-wrap items-center gap-3" role="status">
					<p class="muted">{t("syncPlan.noMatchingItems")}</p>
					<button
						class="btn btn-sm"
						onClick={() => {
							setAuditing(null);
							updateQuery("");
							setTier(MergeTierFilter.All);
						}}
						type="button"
					>
						{t("syncPlan.showAll")}
					</button>
				</div>
			</Show>
		</div>
	);
}

function Tier(props: {
	title: string;
	count: string;
	description: string;
	children?: JSX.Element;
}) {
	return (
		<section aria-label={props.title}>
			<h3 class="section-title flex items-baseline gap-2">
				{props.title}
				<span class="muted font-normal text-[0.8125rem] tabular-nums">
					{props.count}
				</span>
			</h3>
			<p class="muted max-w-2xl text-[0.8125rem]">{props.description}</p>
			<ul class="mt-2 space-y-2">{props.children}</ul>
		</section>
	);
}

function SuggestedRow(props: { row: MergePlanRow; controls: RowControls }) {
	const { t } = useI18n();
	const item = () => props.row.item;
	return (
		<ItemRow
			class="rounded-field border-warning/60 border-l-2 bg-wash-brass/60 p-3"
			controls={props.controls}
			details={
				<ul
					aria-label={t("syncPlan.evidence")}
					class="mt-1.5 flex flex-wrap gap-1.5"
				>
					<Show when={item().matchReason}>
						{(reason) => (
							<li class="badge badge-ghost badge-sm h-auto">
								{matchReasonLabel(reason(), t)}
							</li>
						)}
					</Show>
					<For each={item().evidence}>
						{(evidence) => (
							<li class="badge badge-ghost badge-sm h-auto">
								{evidenceLabel(evidence, t)}
							</li>
						)}
					</For>
				</ul>
			}
			row={props.row}
			status={
				<>
					<span
						class="badge badge-sm badge-soft badge-warning tabular-nums"
						title={t("syncPlan.confidence")}
					>
						{percent(item().confidence)}
					</span>
					<span class="muted text-[0.8125rem]">
						{t(mergeActionLabels[item().action])}
					</span>
				</>
			}
		/>
	);
}

function ConflictRow(props: { row: MergePlanRow; controls: RowControls }) {
	const { t } = useI18n();
	const item = () => props.row.item;
	const resolved = () => item().resolution !== null;
	return (
		<ItemRow
			class={[
				"rounded-field border-l-2 p-3",
				resolved()
					? "border-hairline-strong bg-surface-subtle"
					: "border-error bg-wash-brick",
			]}
			controls={props.controls}
			details={
				<Show when={item().conflictKind}>
					{(kind) => (
						<p class={resolved() ? "muted" : "text-error"}>
							{t(mergeConflictLabels[kind()])}
						</p>
					)}
				</Show>
			}
			row={props.row}
			status={
				<span
					class={[
						"badge badge-sm badge-soft h-auto",
						resolved() ? "badge-success" : "badge-error",
					]}
				>
					{resolved() ? t("syncPlan.resolved") : t("syncPlan.needsDecision")}
				</span>
			}
		/>
	);
}

function AutoResolvedRow(props: { row: MergePlanRow; controls: RowControls }) {
	const { t } = useI18n();
	return (
		<ItemRow
			class="muted py-1 [contain-intrinsic-size:auto_1.75rem] [content-visibility:auto]"
			controls={props.controls}
			row={props.row}
			status={
				<>
					<span class="badge badge-ghost badge-sm">
						{t("syncPlan.autoMerged")}
					</span>
					<span class="text-[0.8125rem]">
						{t(mergeActionLabels[props.row.item.action])}
					</span>
				</>
			}
		/>
	);
}

/** An item with its decisions, opening into the three versions of it. */
function ItemRow(props: {
	row: MergePlanRow;
	controls: RowControls;
	class: JSX.ClassValue;
	status: JSX.Element;
	details?: JSX.Element;
}) {
	const { t } = useI18n();
	const detailId = createUniqueId();
	const [editing, setEditing] = createSignal(false);
	const item = () => props.row.item;
	const isCurrent = () => props.controls.isCurrent(item().itemId);
	const expanded = () => props.controls.isExpanded(item());
	const decisions = createMemo(() =>
		plainDecisionOrder.filter((decision) =>
			item().allowedResolutions.includes(decision),
		),
	);
	const needsFolder = () => item().conflictKind === "peer_write_restricted";
	const canEdit = () =>
		(needsFolder() || item().nodeType !== "separator") &&
		item().allowedResolutions.includes(MergeItemDecision.CustomEdit);
	return (
		<Show
			fallback={
				<li
					class="muted flex items-center gap-1.5 py-1 text-[0.8125rem]"
					style={{ "margin-inline-start": indentation(props.row.depth) }}
				>
					<ItemTitle item={item()} />
				</li>
			}
			when={!props.row.isContext}
		>
			<li
				aria-current={isCurrent() ? "true" : undefined}
				class={[
					props.class,
					{ "outline-2 outline-ring outline-offset-2": isCurrent() },
				]}
				data-item-id={item().itemId}
				data-resolved={item().resolution === null ? "false" : "true"}
				style={{ "margin-inline-start": indentation(props.row.depth) }}
				tabindex={-1}
			>
				<div class="flex flex-wrap items-start gap-x-4 gap-y-2">
					<div class="min-w-0 flex-1 basis-64">
						<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
							<button
								aria-controls={detailId}
								aria-expanded={expanded() ? "true" : "false"}
								class="-ml-1 inline-flex min-w-0 items-center gap-1 rounded-field px-1 text-left"
								onClick={() =>
									props.controls.setExpanded(item().itemId, !expanded())
								}
								title={t("syncPlan.compareVersions")}
								type="button"
							>
								<DisclosureMark open={expanded()} />
								<ItemTitle item={item()} />
							</button>
							{props.status}
						</div>
						{props.details}
						<Show when={props.row.path.length > 0}>
							<p class="muted break-words text-[0.8125rem]">
								{t("syncPlan.inFolder", { folder: props.row.path.join(" / ") })}
							</p>
						</Show>
					</div>
					<Show
						when={
							decisions().length > 0 || canEdit() || item().resolution !== null
						}
					>
						<fieldset class="flex min-w-0 flex-wrap gap-1.5">
							<legend class="sr-only">
								{t("syncPlan.resolveItem", { title: item().mergedTitle })}
							</legend>
							<For each={decisions()}>
								{(decision) => (
									<DecisionButton
										busy={props.controls.busy()}
										chosen={item().resolution === decision}
										itemTitle={item().mergedTitle}
										label={t(mergeDecisionLabels[decision])}
										onChoose={() => {
											setEditing(false);
											void props.controls.decide({
												itemId: item().itemId,
												decision,
											});
										}}
									/>
								)}
							</For>
							<Show when={canEdit()}>
								<DecisionButton
									busy={props.controls.busy()}
									chosen={item().resolution === MergeItemDecision.CustomEdit}
									icon={<Pencil aria-hidden="true" class="size-3.5" />}
									itemTitle={item().mergedTitle}
									label={t(
										needsFolder()
											? "syncPlan.chooseDestination"
											: mergeDecisionLabels[MergeItemDecision.CustomEdit],
									)}
									onChoose={() => setEditing((current) => !current)}
									opened={editing()}
								/>
							</Show>
							<Show when={item().resolution !== null}>
								<button
									aria-label={t("syncPlan.decisionForItem", {
										decision: t("syncPlan.resetDecision"),
										title: item().mergedTitle,
									})}
									class="btn btn-ghost btn-sm"
									disabled={props.controls.busy()}
									onClick={() => {
										setEditing(false);
										props.controls.reset(item().itemId);
									}}
									type="button"
								>
									{t("syncPlan.resetDecision")}
								</button>
							</Show>
						</fieldset>
					</Show>
				</div>
				<Show when={editing() && canEdit()}>
					<Show
						when={needsFolder()}
						fallback={
							<CustomEditForm
								busy={props.controls.busy()}
								item={item()}
								onClose={() => setEditing(false)}
								onSubmit={(resolution) => props.controls.decide(resolution)}
							/>
						}
					>
						<label class="block text-sm">
							{t("syncPlan.chooseDestination")}
							<select
								class="select w-full"
								disabled={props.controls.busy()}
								onChange={async (event) => {
									const customParentItemId = event.currentTarget.value;
									event.currentTarget.value = "";
									if (
										customParentItemId &&
										(await props.controls.decide({
											itemId: item().itemId,
											decision: MergeItemDecision.CustomEdit,
											customParentItemId,
										}))
									)
										setEditing(false);
								}}
							>
								<option value="">{t("syncPlan.chooseDestination")}</option>
								<For
									each={props.controls
										.folders()
										.filter((folder) => folder.itemId !== item().itemId)}
								>
									{(folder) => (
										<option value={folder.itemId}>
											{[
												folder.localState?.parentPath,
												folder.localState?.title || t("syncPlan.untitled"),
											]
												.filter(Boolean)
												.join(" / ")}
										</option>
									)}
								</For>
							</select>
						</label>
					</Show>
				</Show>
				<div id={detailId}>
					<Show when={expanded()}>
						<ThreeWayComparison item={item()} />
					</Show>
				</div>
			</li>
		</Show>
	);
}

function DisclosureMark(props: { open: boolean }) {
	return (
		<ChevronRight
			aria-hidden="true"
			class={`muted size-4 flex-none transition-transform duration-150 ${props.open ? "rotate-90" : ""}`}
		/>
	);
}

function DecisionButton(props: {
	label: string;
	itemTitle: string;
	chosen: boolean;
	busy: boolean;
	icon?: JSX.Element;
	/** For one that asks for more first. */
	opened?: boolean;
	onChoose: () => void;
}) {
	const { t } = useI18n();
	return (
		<button
			aria-expanded={
				props.opened === undefined ? undefined : props.opened ? "true" : "false"
			}
			aria-label={t("syncPlan.decisionForItem", {
				decision: props.label,
				title: props.itemTitle,
			})}
			aria-pressed={props.chosen ? "true" : "false"}
			class={["btn btn-sm", { "btn-primary": props.chosen }]}
			disabled={props.busy}
			onClick={() => props.onChoose()}
			type="button"
		>
			{props.icon}
			{props.label}
		</button>
	);
}

function ItemTitle(props: { item: LocalMergePlanItem }) {
	const { t } = useI18n();
	return (
		<span class="inline-flex min-w-0 items-center gap-1.5">
			<Switch fallback={<Minus aria-hidden="true" class="size-4 flex-none" />}>
				<Match when={props.item.nodeType === "folder"}>
					<Folder aria-hidden="true" class="folder-glyph" />
				</Match>
				<Match when={props.item.nodeType === "bookmark"}>
					<Bookmark aria-hidden="true" class="muted size-4 flex-none" />
				</Match>
			</Switch>
			<span class="min-w-0 break-words font-semibold">
				{props.item.mergedTitle ||
					props.item.mergedUrl ||
					t("syncPlan.untitled")}
			</span>
		</span>
	);
}

/** Deep enough to read as a tree without leaving the popup's width. */
function indentation(depth: number): string {
	return `${Math.min(depth, 6) * 0.875}rem`;
}
