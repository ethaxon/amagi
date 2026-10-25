import FolderInput from "@lucide/solid/icons/folder-input";
import RotateCcw from "@lucide/solid/icons/rotate-ccw";
import Star from "@lucide/solid/icons/star";
import StarOff from "@lucide/solid/icons/star-off";
import Tags from "@lucide/solid/icons/tags";
import Trash2 from "@lucide/solid/icons/trash";
import X from "@lucide/solid/icons/x";
import type { JSX } from "@solidjs/web";
import {
	createEffect,
	createMemo,
	createSignal,
	createUniqueId,
	For,
	Show,
} from "solid-js";
import type {
	AppCoreBatchNodesAction,
	AppCoreBookmarkNodeView,
} from "../../../api-client";
import { AppCoreBatchActionType, BATCH_NODES_LIMIT } from "../../../api-client";
import { ConfirmDialog, Dialog } from "../../../components/ui/dialog";
import { Field } from "../../../components/ui/field";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import { TagInput } from "../../../components/ui/tag-input";
import { type SimpleMessageKey, useI18n } from "../../../i18n";
import { type BookmarkTree, displayTitle } from "./-tree-model";

const BatchDialog = {
	Move: "move",
	Tags: "tags",
	Delete: "delete",
	Restore: "restore",
} as const;

type BatchDialog = (typeof BatchDialog)[keyof typeof BatchDialog];

/** Checks everything listed, or nothing; mixed while only some is checked. */
export function SelectAllCheckbox(props: {
	checkedCount: number;
	totalCount: number;
	onChange: (checked: boolean) => void;
}) {
	const { t } = useI18n();
	let element: HTMLInputElement | undefined;

	createEffect(
		() => props.checkedCount > 0 && props.checkedCount < props.totalCount,
		(mixed) => {
			if (element) {
				element.indeterminate = mixed;
			}
		},
	);

	return (
		<label class="-my-2 -ml-2 flex min-h-(--row-height) flex-none cursor-pointer items-center px-2">
			<input
				aria-label={t("libraries.selectAllInThisFolder")}
				checked={
					props.checkedCount > 0 && props.checkedCount === props.totalCount
				}
				class="checkbox checkbox-xs"
				onChange={(event) => props.onChange(event.currentTarget.checked)}
				ref={(next) => {
					element = next;
				}}
				type="checkbox"
			/>
		</label>
	);
}

/** What can be done with the checked items; failures stay here, beside them. */
export function BatchBar(props: {
	nodes: readonly AppCoreBookmarkNodeView[];
	tree: BookmarkTree;
	busy: boolean;
	onClear: () => void;
	/** Rejects with what to show. */
	onBatch: (action: AppCoreBatchNodesAction) => Promise<void>;
}) {
	const { t } = useI18n();
	const hintId = createUniqueId();
	const [dialog, setDialog] = createSignal<BatchDialog | null>(null);
	const [error, setError] = createSignal<string | null>(null);

	const count = createMemo(() => props.nodes.length);
	const allDeleted = createMemo(() =>
		props.nodes.every((node) => node.isDeleted),
	);
	const allLive = createMemo(() =>
		props.nodes.every((node) => !node.isDeleted),
	);
	const onlyBookmarks = createMemo(() =>
		props.nodes.every((node) => node.nodeType === "bookmark"),
	);
	const hint = createMemo(() =>
		count() > BATCH_NODES_LIMIT
			? t("libraries.selectAtMostLimitItems", { limit: BATCH_NODES_LIMIT })
			: !allDeleted() && !allLive()
				? t("libraries.deletedItemsCurrentOnesCannot")
				: allLive() && !onlyBookmarks()
					? t("libraries.tagsStarsApplyBookmarksOnly")
					: null,
	);
	const editable = createMemo(
		() => !props.busy && allLive() && count() <= BATCH_NODES_LIMIT,
	);
	const nestedCount = createMemo(() =>
		props.nodes.reduce(
			(total, node) => total + props.tree.countLiveDescendants(node.id),
			0,
		),
	);
	const deletedNestedCount = createMemo(() =>
		props.nodes.reduce(
			(total, node) => total + props.tree.countDeletedDescendants(node.id),
			0,
		),
	);

	const open = (next: BatchDialog) => {
		setError(null);
		setDialog(next);
	};
	const run = async (action: AppCoreBatchNodesAction) => {
		setError(null);
		try {
			await props.onBatch(action);
			setDialog(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	return (
		<div
			aria-label={t("libraries.selectedItems")}
			class="flex min-w-0 flex-1 flex-wrap items-center gap-x-0.5 gap-y-1"
			role="toolbar"
		>
			<p
				aria-live="polite"
				class="min-w-0 flex-1 whitespace-nowrap font-semibold"
			>
				{t("libraries.countSelected", { count: count() })}
			</p>
			<Show
				fallback={
					<BatchButton
						disabled={props.busy || count() > BATCH_NODES_LIMIT}
						hintId={hint() ? hintId : undefined}
						icon={<RotateCcw aria-hidden="true" class="size-4" />}
						label={t("libraries.restore")}
						onClick={() => {
							if (deletedNestedCount() > 0) {
								open(BatchDialog.Restore);
							} else {
								void run({
									type: AppCoreBatchActionType.Restore,
									recursive: false,
								});
							}
						}}
					/>
				}
				when={!allDeleted()}
			>
				<BatchButton
					disabled={!editable()}
					hintId={hint() ? hintId : undefined}
					icon={<FolderInput aria-hidden="true" class="size-4" />}
					label={t("libraries.move")}
					onClick={() => open(BatchDialog.Move)}
				/>
				<BatchButton
					disabled={!editable() || !onlyBookmarks()}
					hintId={hint() ? hintId : undefined}
					icon={<Tags aria-hidden="true" class="size-4" />}
					label={t("common.tags")}
					onClick={() => open(BatchDialog.Tags)}
				/>
				<BatchButton
					disabled={!editable() || !onlyBookmarks()}
					hintId={hint() ? hintId : undefined}
					icon={<Star aria-hidden="true" class="size-4" />}
					label={t("libraries.star")}
					onClick={() =>
						void run({ type: AppCoreBatchActionType.SetStarred, starred: true })
					}
				/>
				<BatchButton
					disabled={!editable() || !onlyBookmarks()}
					hintId={hint() ? hintId : undefined}
					icon={<StarOff aria-hidden="true" class="size-4" />}
					label={t("libraries.unstar")}
					onClick={() =>
						void run({
							type: AppCoreBatchActionType.SetStarred,
							starred: false,
						})
					}
				/>
				<BatchButton
					disabled={!editable()}
					hintId={hint() ? hintId : undefined}
					icon={<Trash2 aria-hidden="true" class="size-4" />}
					label={t("libraries.delete")}
					onClick={() => open(BatchDialog.Delete)}
				/>
			</Show>
			<button
				aria-label={t("libraries.clearSelection")}
				class="btn btn-ghost btn-square btn-sm"
				onClick={() => props.onClear()}
				title={t("libraries.clearSelectionEsc")}
				type="button"
			>
				<X aria-hidden="true" class="size-4" />
			</button>
			<Show when={hint()}>
				{(message) => (
					<p class="muted basis-full text-xs" id={hintId}>
						{message()}
					</p>
				)}
			</Show>
			<Show when={dialog() === null && error()}>
				{(message) => (
					<div class="basis-full py-1">
						<Notice
							title={t("libraries.nothingWasChanged")}
							tone={NoticeTone.Error}
						>
							{message()}
						</Notice>
					</div>
				)}
			</Show>
			<Dialog
				onClose={() => setDialog(null)}
				open={dialog() === BatchDialog.Move}
				title={t("libraries.moveCountItem", { count: count() })}
			>
				<MoveForm
					busy={props.busy}
					error={error()}
					nodes={props.nodes}
					onMove={(parentId) =>
						void run({ type: AppCoreBatchActionType.Move, parentId })
					}
					tree={props.tree}
				/>
			</Dialog>
			<Dialog
				onClose={() => setDialog(null)}
				open={dialog() === BatchDialog.Tags}
				title={t("libraries.tagCountBookmark", { count: count() })}
			>
				<TagsForm
					busy={props.busy}
					error={error()}
					nodes={props.nodes}
					onApply={(action) => void run(action)}
				/>
			</Dialog>
			<Dialog
				onClose={() => setDialog(null)}
				open={dialog() === BatchDialog.Restore}
				title={t("libraries.restoreCountItem", { count: count() })}
			>
				<p class="muted">
					{t("libraries.selectedFoldersHoldCountItem", {
						count: deletedNestedCount(),
					})}
				</p>
				<ActionError message={error()} />
				<div class="mt-5 flex flex-wrap gap-2">
					<button
						class="btn btn-primary btn-sm"
						disabled={props.busy}
						onClick={() =>
							void run({
								type: AppCoreBatchActionType.Restore,
								recursive: true,
							})
						}
						type="button"
					>
						{t("libraries.restoreWithContents")}
					</button>
					<button
						class="btn btn-sm"
						disabled={props.busy}
						onClick={() =>
							void run({
								type: AppCoreBatchActionType.Restore,
								recursive: false,
							})
						}
						type="button"
					>
						{t("libraries.restoreSelectedOnly")}
					</button>
				</div>
			</Dialog>
			<ConfirmDialog
				busy={props.busy}
				confirmLabel={t("libraries.deleteItems", { count: count() })}
				destructive
				onCancel={() => setDialog(null)}
				onConfirm={() =>
					void run({
						type: AppCoreBatchActionType.Delete,
						recursive: nestedCount() > 0,
					})
				}
				open={dialog() === BatchDialog.Delete}
				title={t("libraries.deleteItemsQuestion", { count: count() })}
			>
				{nestedCount() > 0
					? t("libraries.theyEverythingInsideFoldersCount", {
							count: count() + nestedCount(),
						})
					: t("libraries.theyLeaveLibraryNowRemoved")}{" "}
				{t("libraries.canRestoreThemFromDeleted")}
				<ActionError message={error()} />
			</ConfirmDialog>
		</div>
	);
}

function BatchButton(props: {
	label: string;
	icon: JSX.Element;
	disabled: boolean;
	hintId: string | undefined;
	onClick: () => void;
}) {
	return (
		<button
			aria-describedby={props.hintId}
			aria-label={props.label}
			class="btn btn-ghost btn-sm max-@[40rem]/list:btn-square"
			disabled={props.disabled}
			onClick={() => props.onClick()}
			title={props.label}
			type="button"
		>
			{props.icon}
			<span class="hidden @min-[40rem]/list:inline">{props.label}</span>
		</button>
	);
}

function MoveForm(props: {
	nodes: readonly AppCoreBookmarkNodeView[];
	tree: BookmarkTree;
	busy: boolean;
	error: string | null;
	onMove: (parentId: string) => void;
}) {
	const { t } = useI18n();
	const targets = createMemo(() => {
		const from = props.nodes.at(0)?.parentId;
		return props.tree
			.moveTargets(...props.nodes.map((node) => node.id))
			.filter((row) => row.node.id !== from);
	});
	const [chosen, setChosen] = createSignal<string | null>(null);
	const parentId = createMemo(() => {
		const rows = targets();
		return rows.some((row) => row.node.id === chosen())
			? chosen()
			: (rows.at(0)?.node.id ?? null);
	});

	return (
		<Show
			fallback={<p class="muted">{t("libraries.thereNoOtherFolderMove")}</p>}
			when={parentId()}
		>
			{(target) => (
				<form
					class="space-y-4"
					onSubmit={(event) => {
						event.preventDefault();
						props.onMove(target());
					}}
				>
					<Field for="batch-move-target" label={t("common.folder")}>
						<select
							class="select w-full"
							id="batch-move-target"
							onChange={(event) => setChosen(event.currentTarget.value)}
							value={target()}
						>
							<For each={targets()} keyed={(row) => row.node.id}>
								{(row) => (
									<option value={row().node.id}>
										{`${" ".repeat(row().depth)}${displayTitle(row().node, t)}`}
									</option>
								)}
							</For>
						</select>
					</Field>
					<ActionError message={props.error} />
					<button
						class="btn btn-primary btn-sm"
						disabled={props.busy}
						type="submit"
					>
						{props.busy ? t("libraries.moving") : t("libraries.moveHere")}
					</button>
				</form>
			)}
		</Show>
	);
}

type TagActionType =
	| typeof AppCoreBatchActionType.AddTags
	| typeof AppCoreBatchActionType.RemoveTags;

const tagActionOptions: ReadonlyArray<{
	value: TagActionType;
	label: SimpleMessageKey;
}> = [
	{ value: AppCoreBatchActionType.AddTags, label: "libraries.add" },
	{ value: AppCoreBatchActionType.RemoveTags, label: "common.remove" },
];

function TagsForm(props: {
	nodes: readonly AppCoreBookmarkNodeView[];
	busy: boolean;
	error: string | null;
	onApply: (action: AppCoreBatchNodesAction) => void;
}) {
	const { t } = useI18n();
	const [type, setType] = createSignal<TagActionType>(
		AppCoreBatchActionType.AddTags,
	);
	const [added, setAdded] = createSignal<readonly string[]>([]);
	const [removed, setRemoved] = createSignal<readonly string[]>([]);
	const [missing, setMissing] = createSignal(false);
	const usedTags = createMemo(() =>
		[...new Set(props.nodes.flatMap((node) => node.meta?.tags ?? []))].sort(),
	);

	return (
		<form
			class="space-y-4"
			onSubmit={(event) => {
				event.preventDefault();
				const tags = [
					...(type() === AppCoreBatchActionType.AddTags ? added() : removed()),
				];
				setMissing(tags.length === 0);
				if (tags.length > 0) {
					props.onApply({ type: type(), tags });
				}
			}}
		>
			<SegmentedControl
				legend={t("libraries.addOrRemoveTags")}
				name="batch-tag-action"
				onChange={(next) => {
					setMissing(false);
					setType(next);
				}}
				options={tagActionOptions.map((option) => ({
					...option,
					label: t(option.label),
				}))}
				value={type()}
			/>
			<Show
				fallback={
					<Show
						fallback={
							<p class="muted">{t("libraries.noneTheseBookmarksTagYet")}</p>
						}
						when={usedTags().length > 0}
					>
						<fieldset>
							<legend class="field-label">{t("libraries.tagsToRemove")}</legend>
							<div class="flex flex-wrap gap-x-4 gap-y-1">
								<For each={usedTags()}>
									{(tag) => (
										<label class="flex min-h-8 min-w-0 items-center gap-2">
											<input
												checked={removed().includes(tag)}
												class="checkbox checkbox-xs"
												onChange={(event) => {
													const { checked } = event.currentTarget;
													setMissing(false);
													setRemoved((tags) =>
														checked
															? [...tags, tag]
															: tags.filter((entry) => entry !== tag),
													);
												}}
												type="checkbox"
											/>
											<span class="min-w-0 break-all">{tag}</span>
										</label>
									)}
								</For>
							</div>
						</fieldset>
					</Show>
				}
				when={type() === AppCoreBatchActionType.AddTags}
			>
				<Field
					for="batch-tags"
					hint={t("libraries.pressEnterOrCommaAdd")}
					label={t("libraries.tagsToAdd")}
				>
					<TagInput
						id="batch-tags"
						onChange={(update) => {
							setMissing(false);
							setAdded((tags) => update(tags));
						}}
						tags={added()}
					/>
				</Field>
			</Show>
			<Show when={missing()}>
				<p class="text-[0.8125rem] text-error" role="alert">
					{t("libraries.chooseAtLeastOneTag")}
				</p>
			</Show>
			<ActionError message={props.error} />
			<button
				class="btn btn-primary btn-sm"
				disabled={
					props.busy ||
					(type() === AppCoreBatchActionType.RemoveTags &&
						usedTags().length === 0)
				}
				type="submit"
			>
				{type() === AppCoreBatchActionType.AddTags
					? t("libraries.addTags")
					: t("libraries.removeTags")}
			</button>
		</form>
	);
}

function ActionError(props: { message: string | null }) {
	const { t } = useI18n();
	return (
		<Show when={props.message}>
			{(message) => (
				<div class="mt-4">
					<Notice
						title={t("libraries.nothingWasChanged")}
						tone={NoticeTone.Error}
					>
						{message()}
					</Notice>
				</div>
			)}
		</Show>
	);
}
