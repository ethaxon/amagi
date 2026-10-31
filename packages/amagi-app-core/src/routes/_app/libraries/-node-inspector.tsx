import ChevronRight from "@lucide/solid/icons/chevron-right";
import Trash2 from "@lucide/solid/icons/trash";
import X from "@lucide/solid/icons/x";
import { pickBy } from "es-toolkit/object";
import { isEqual } from "es-toolkit/predicate";
import { createMemo, createSignal, For, Show } from "solid-js";
import type {
	AppCoreBookmarkNodeView,
	AppCoreEnrichNodeInput,
	AppCoreEnrichNodeResponse,
	AppCoreMoveNodeInput,
	AppCoreUpdateNodeInput,
} from "../../../api-client";
import {
	type BookmarkMetadataPatch,
	ReadingState,
} from "../../../bookmarks/metadata";
import { ConfirmDialog } from "../../../components/ui/dialog";
import { Field } from "../../../components/ui/field";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { StarToggle } from "../../../components/ui/star-toggle";
import { TagInput } from "../../../components/ui/tag-input";
import { type SimpleMessageKey, useI18n } from "../../../i18n";
import { NodeTile } from "./-node-glyph";
import { PageInfo, type PageLookup } from "./-page-info";
import {
	type BookmarkTree,
	displayTitle,
	normalizeUrlInput,
} from "./-tree-model";

// What the server accepts, so typing stops where a save would be refused.
const DESCRIPTION_LIMIT = 4000;

const readingStateOptions: ReadonlyArray<{
	value: ReadingState;
	label: SimpleMessageKey;
}> = [
	{ value: ReadingState.Unread, label: "libraries.unread" },
	{ value: ReadingState.Reading, label: "libraries.reading" },
	{ value: ReadingState.Archived, label: "libraries.archived" },
];

/** Only what changed; `null` sends no request. */
export interface NodeSaveInput {
	update: AppCoreUpdateNodeInput | null;
	move: AppCoreMoveNodeInput | null;
	meta: BookmarkMetadataPatch | null;
}

interface NodeDraft {
	id: string;
	title: string;
	url: string;
	sortKey: string;
	parentId: string;
	description: string;
	tags: readonly string[];
	starred: boolean;
	readingState: ReadingState | "";
}

export function NodeInspector(props: {
	node: AppCoreBookmarkNodeView;
	tree: BookmarkTree;
	/** Nothing about a vault's bookmarks is looked up outside the server. */
	inVault: boolean;
	busy: boolean;
	/** The bookmark whose page is being read, if any. */
	enrichingNodeId: string | null;
	onSave: (nodeId: string, input: NodeSaveInput) => void;
	onDelete: (nodeId: string, recursive: boolean) => void;
	onRestore: (nodeId: string, recursive: boolean) => void;
	/** Rejects with what to show. */
	onEnrich: (
		nodeId: string,
		input: AppCoreEnrichNodeInput,
	) => Promise<AppCoreEnrichNodeResponse>;
	onClose: () => void;
}) {
	const { t, formatDateTime } = useI18n();
	// Keyed by value so a background refetch does not discard unsaved typing.
	const saved = createMemo(
		(): NodeDraft => ({
			id: props.node.id,
			title: props.node.title,
			url: props.node.url ?? "",
			sortKey: props.node.sortKey,
			parentId: props.node.parentId ?? "",
			description: props.node.meta?.description ?? "",
			tags: props.node.meta?.tags ?? [],
			starred: props.node.meta?.starred ?? false,
			readingState: props.node.meta?.readingState ?? "",
		}),
		{ equals: isEqual },
	);
	const [edit, setEdit] = createSignal<{ base: NodeDraft; draft: NodeDraft }>(
		(previous) => {
			const base = saved();
			if (previous?.base.id !== base.id) {
				return { base, draft: base };
			}
			// A save spans several requests, so one can land without the next. Fields
			// the server did not change keep what was typed.
			return {
				base,
				draft: {
					...base,
					...pickBy(previous.draft, (_, key) =>
						isEqual(base[key], previous.base[key]),
					),
				},
			};
		},
	);
	const draft = () => edit().draft;
	const change = (fields: Partial<NodeDraft>) =>
		setEdit((current) => ({
			...current,
			draft: { ...current.draft, ...fields },
		}));
	const [urlError, setUrlError] = createSignal<string | null>(null);
	const [confirmingDelete, setConfirmingDelete] = createSignal(false);

	const [lastLookup, setLastLookup] = createSignal<PageLookup | null>(null);
	const lookup = createMemo(() => {
		const current = lastLookup();
		return current?.nodeId === props.node.id ? current : null;
	});
	const fetching = createMemo(() => props.enrichingNodeId === props.node.id);
	const busy = createMemo(() => props.busy || fetching());
	const lookupBlockedBy = createMemo(() => {
		if (!/^https?:\/\//i.test(saved().url)) {
			return t("libraries.onlyWebPagesCanLooked");
		}
		// What the server stores would replace notes that are still being typed.
		return draft().url !== saved().url ||
			draft().description !== saved().description
			? t("libraries.saveOrDiscardChangedAddress")
			: null;
	});
	let latestLookup = 0;
	const fetchPageInfo = async (options: { overwriteDescription: boolean }) => {
		const nodeId = props.node.id;
		latestLookup += 1;
		const thisLookup = latestLookup;
		let settled: PageLookup;
		try {
			settled = {
				nodeId,
				status: "fetched",
				response: await props.onEnrich(nodeId, {
					...options,
					fetchFavicon: true,
				}),
			};
		} catch (error) {
			settled = { nodeId, status: "failed", error };
		}
		// A lookup of another bookmark may have started meanwhile.
		if (thisLookup === latestLookup) {
			setLastLookup(settled);
		}
	};
	let titleInput: HTMLInputElement | undefined;

	const dirty = createMemo(() => !isEqual(draft(), saved()));
	const deleteLabel = createMemo(() =>
		props.node.nodeType === "folder"
			? t("libraries.deleteFolder")
			: props.node.nodeType === "separator"
				? t("libraries.deleteSeparator")
				: t("libraries.deleteBookmark"),
	);
	const isRoot = createMemo(() => props.tree.isRoot(props.node));
	const readOnly = createMemo(() => isRoot() || props.node.isDeleted);
	const hasMeta = createMemo(
		() => !isRoot() && props.node.nodeType !== "separator",
	);
	const descendantCount = createMemo(() =>
		props.tree.countLiveDescendants(props.node.id),
	);

	const deletedInside = createMemo(() =>
		props.tree.countDeletedDescendants(props.node.id),
	);

	const submit = () => {
		const next = draft();
		const base = saved();
		let url: string | undefined;
		if (props.node.nodeType === "bookmark" && next.url !== base.url) {
			const parsed = normalizeUrlInput(next.url);
			if (!parsed) {
				setUrlError(t("common.enterWebAddressSuchExample"));
				return;
			}
			url = parsed;
		}
		setUrlError(null);
		const title = next.title.trim() || base.title;
		const sortKey = next.sortKey.trim() || base.sortKey;
		const description = next.description.trim();
		const update: AppCoreUpdateNodeInput = {
			...(title === base.title ? {} : { title }),
			...(url === undefined ? {} : { url }),
			...(sortKey === base.sortKey ? {} : { sortKey }),
		};
		const meta: BookmarkMetadataPatch = {
			...(description === base.description ? {} : { description }),
			...(isEqual(next.tags, base.tags) ? {} : { tags: [...next.tags] }),
			...(next.starred === base.starred ? {} : { starred: next.starred }),
			...(next.readingState === base.readingState
				? {}
				: { readingState: next.readingState }),
		};
		const input: NodeSaveInput = {
			update: Object.keys(update).length > 0 ? update : null,
			move:
				next.parentId !== base.parentId
					? {
							parentId: next.parentId,
							// Omitted unless edited, so the server places it last.
							...(sortKey === base.sortKey ? {} : { sortKey }),
						}
					: null,
			meta: Object.keys(meta).length > 0 ? meta : null,
		};
		// As sent, so that only a failed request leaves the form dirty.
		change({ title, sortKey, description, url: url ?? base.url });
		if (input.update || input.move || input.meta) {
			props.onSave(base.id, input);
		}
	};

	return (
		<section aria-label={t("common.details")} class="flex h-full flex-col">
			<header class="flex flex-none min-h-12 items-center gap-2 border-hairline border-b pr-2 pl-4">
				<Show when={props.node.nodeType !== "separator"}>
					<NodeTile
						faviconAssetId={props.node.meta?.faviconAssetId}
						type={props.node.nodeType}
						url={props.node.url}
					/>
				</Show>
				<h2 class="pane-title min-w-0 flex-1 truncate">
					{props.node.nodeType === "folder"
						? t("common.folderDetails")
						: props.node.nodeType === "separator"
							? t("libraries.separatorDetails")
							: t("libraries.bookmarkDetails")}
				</h2>
				<button
					aria-label={t("libraries.closeDetails")}
					class="btn btn-ghost btn-square btn-sm"
					onClick={() => props.onClose()}
					type="button"
				>
					<X aria-hidden="true" class="size-4" />
				</button>
			</header>
			<div class="min-h-0 flex-1 form-stack overflow-y-auto p-4">
				<Show when={props.node.isDeleted}>
					<Show
						fallback={
							<Notice
								actions={
									<button
										class="btn btn-sm"
										disabled={busy()}
										onClick={() => props.onRestore(props.node.id, false)}
										type="button"
									>
										{t("libraries.restore")}
									</button>
								}
								tone={NoticeTone.Warning}
							>
								{t("libraries.thisItemIsDeleted")}
							</Notice>
						}
						when={deletedInside() > 0}
					>
						<Notice tone={NoticeTone.Warning}>
							<p>
								{t("libraries.folderDeletedCountItemInside", {
									count: deletedInside(),
								})}
							</p>
							<div class="mt-2.5 flex flex-wrap gap-1.5">
								<button
									class="btn btn-sm"
									disabled={busy()}
									onClick={() => props.onRestore(props.node.id, true)}
									type="button"
								>
									{t("libraries.restoreFolderContents")}
								</button>
								<button
									class="btn btn-ghost btn-sm"
									disabled={busy()}
									onClick={() => props.onRestore(props.node.id, false)}
									type="button"
								>
									{t("libraries.restoreFolderOnly")}
								</button>
							</div>
						</Notice>
					</Show>
				</Show>
				<Show when={isRoot()}>
					<Notice tone={NoticeTone.Info}>
						{t("libraries.folderLibraryItselfSoCannot")}
					</Notice>
				</Show>
				<form
					class="field-groups"
					id="node-form"
					onSubmit={(event) => {
						event.preventDefault();
						submit();
					}}
				>
					{/* What it is, where it is filed, then what you made of it. */}
					<Show when={props.node.nodeType !== "separator"}>
						<div class="control-stack">
							<Field for="node-title" label={t("common.title")}>
								<input
									class="input w-full"
									disabled={readOnly()}
									id="node-title"
									ref={(element) => {
										titleInput = element;
									}}
									onInput={(event) => {
										change({ title: event.currentTarget.value });
									}}
									type="text"
									value={draft().title}
								/>
							</Field>
							<Show when={props.node.nodeType === "bookmark"}>
								<Field
									error={urlError()}
									for="node-url"
									label={t("common.address")}
								>
									<textarea
										aria-invalid={urlError() ? "true" : "false"}
										class="textarea min-h-14 w-full break-all font-mono text-[0.8125rem]"
										disabled={readOnly()}
										id="node-url"
										onInput={(event) => {
											change({ url: event.currentTarget.value });
										}}
										rows={2}
										spellcheck="false"
										value={draft().url}
									/>
								</Field>
							</Show>
						</div>
					</Show>
					<Show when={!isRoot()}>
						<div class="control-stack">
							<Field for="node-parent" label={t("common.folder")}>
								<select
									class="select w-full"
									disabled={readOnly()}
									id="node-parent"
									onChange={(event) => {
										change({ parentId: event.currentTarget.value });
									}}
									value={draft().parentId}
								>
									<For
										each={props.tree.moveTargets(props.node.id)}
										keyed={(row) => row.node.id}
									>
										{(row) => (
											<option value={row().node.id}>
												{`${"\u2003".repeat(row().depth)}${displayTitle(row().node, t)}`}
											</option>
										)}
									</For>
								</select>
							</Field>
							<details class="group">
								<summary class="-ml-1 flex w-fit list-none items-center gap-1 rounded-field px-1 text-[0.8125rem]">
									<ChevronRight
										aria-hidden="true"
										class="muted size-3.5 transition-transform duration-150 group-open:rotate-90"
									/>
									{t("libraries.ordering")}
								</summary>
								<div class="pt-3">
									<Field
										for="node-sort-key"
										hint={t("libraries.itemsFolderListedOrderKey")}
										label={t("libraries.sortKey")}
									>
										<input
											class="input w-full font-mono text-[0.8125rem]"
											disabled={readOnly()}
											id="node-sort-key"
											onInput={(event) => {
												change({ sortKey: event.currentTarget.value });
											}}
											spellcheck="false"
											type="text"
											value={draft().sortKey}
										/>
									</Field>
								</div>
							</details>
						</div>
					</Show>
					<Show when={hasMeta()}>
						<div class="control-stack">
							<div class="flex items-end gap-2">
								<Show when={props.node.nodeType === "bookmark"}>
									<Field
										class="min-w-0 flex-1"
										for="node-reading-state"
										label={t("libraries.readingState")}
									>
										<select
											class="select w-full"
											disabled={readOnly()}
											id="node-reading-state"
											onChange={(event) => {
												const value = event.currentTarget.value;
												change({
													readingState:
														readingStateOptions.find(
															(option) => option.value === value,
														)?.value ?? "",
												});
											}}
											value={draft().readingState}
										>
											<option value="">{t("libraries.none")}</option>
											<For each={readingStateOptions}>
												{(option) => (
													<option value={option.value}>
														{t(option.label)}
													</option>
												)}
											</For>
										</select>
									</Field>
								</Show>
								<StarToggle
									disabled={readOnly()}
									label={t("common.starred")}
									onChange={(starred) => change({ starred })}
									pressed={draft().starred}
									size="md"
								/>
							</div>
							<Field
								for="node-tags"
								hint={
									readOnly() ? undefined : t("libraries.pressEnterOrCommaAdd")
								}
								label={t("common.tags")}
							>
								<TagInput
									disabled={readOnly()}
									id="node-tags"
									onChange={(update) =>
										setEdit((current) => ({
											...current,
											draft: {
												...current.draft,
												tags: update(current.draft.tags),
											},
										}))
									}
									tags={draft().tags}
								/>
							</Field>
							<Field for="node-description" label={t("common.notes")}>
								<textarea
									class="textarea min-h-18 w-full"
									disabled={readOnly() || fetching()}
									id="node-description"
									maxlength={DESCRIPTION_LIMIT}
									onInput={(event) => {
										change({ description: event.currentTarget.value });
									}}
									rows={3}
									value={draft().description}
								/>
							</Field>
						</div>
					</Show>
				</form>
				<Show
					when={
						props.node.nodeType === "bookmark" &&
						(!props.node.isDeleted ||
							props.node.meta?.pageTitle ||
							props.node.meta?.canonicalUrl)
					}
				>
					<PageInfo
						blockedBy={lookupBlockedBy()}
						busy={props.busy}
						fetching={fetching()}
						hasNotes={saved().description !== ""}
						inVault={props.inVault}
						lookup={lookup()}
						node={props.node}
						onFetch={(options) => void fetchPageInfo(options)}
						onUseTitle={(title) => {
							change({ title });
							titleInput?.focus();
						}}
						titleInUse={draft().title}
					/>
				</Show>
				<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 divided-section text-[0.8125rem]">
					<dt class="muted">{t("libraries.added")}</dt>
					<dd>{formatDateTime(props.node.createdAt)}</dd>
					<dt class="muted">{t("libraries.changed")}</dt>
					<dd>{formatDateTime(props.node.updatedAt)}</dd>
					<Show when={props.node.nodeType === "folder"}>
						<dt class="muted">{t("libraries.contains")}</dt>
						<dd>{t("libraries.countItem", { count: descendantCount() })}</dd>
					</Show>
				</dl>
			</div>
			<Show when={!readOnly()}>
				<footer class="flex flex-none items-center gap-2 border-hairline border-t px-4 py-3">
					<Show when={dirty()}>
						<button
							class="btn btn-primary btn-sm"
							disabled={busy()}
							form="node-form"
							type="submit"
						>
							{t("libraries.saveChanges")}
						</button>
						<button
							class="btn btn-ghost btn-sm"
							onClick={() => {
								setUrlError(null);
								change(saved());
							}}
							type="button"
						>
							{t("common.discard")}
						</button>
					</Show>
					<button
						class="btn btn-danger btn-sm ml-auto"
						disabled={busy()}
						onClick={() => setConfirmingDelete(true)}
						title={deleteLabel()}
						type="button"
					>
						<Trash2 aria-hidden="true" class="size-4" />
						{/* Steps back while there are changes to settle. */}
						<span class={{ "sr-only": dirty() }}>{deleteLabel()}</span>
					</button>
				</footer>
			</Show>
			<ConfirmDialog
				confirmLabel={deleteLabel()}
				destructive
				onCancel={() => setConfirmingDelete(false)}
				onConfirm={() => {
					setConfirmingDelete(false);
					props.onDelete(props.node.id, descendantCount() > 0);
				}}
				open={confirmingDelete()}
				title={
					props.node.nodeType === "separator"
						? t("libraries.deleteThisSeparator")
						: t("common.deleteName", { name: displayTitle(props.node, t) })
				}
			>
				<Show
					fallback={t("libraries.leavesLibraryNowRemovedFrom")}
					when={descendantCount() > 0}
				>
					{t("libraries.folderEverythingCountItemLeave", {
						count: descendantCount(),
					})}
				</Show>
			</ConfirmDialog>
		</section>
	);
}
