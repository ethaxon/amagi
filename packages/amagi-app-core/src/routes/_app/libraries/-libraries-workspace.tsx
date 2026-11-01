import ChevronLeft from "@lucide/solid/icons/chevron-left";
import ChevronRight from "@lucide/solid/icons/chevron-right";
import FolderOpen from "@lucide/solid/icons/folder-open";
import PanelRight from "@lucide/solid/icons/panel-right";
import Plus from "@lucide/solid/icons/plus";
import Star from "@lucide/solid/icons/star";
import Trash2 from "@lucide/solid/icons/trash";
import { type } from "arktype";
import { debounce } from "es-toolkit/function";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	onCleanup,
	onSettled,
	Show,
	untrack,
} from "solid-js";
import type {
	AppCoreBatchNodesAction,
	AppCoreBookmarkNodeType,
	AppCoreCreateNodeInput,
	AppCoreEnrichNodeInput,
	AppCoreEnrichNodeResponse,
	AppCoreMoveNodeInput,
} from "../../../api-client";
import { EmptyState } from "../../../components/ui/empty-state";
import { StarToggle } from "../../../components/ui/star-toggle";
import { useI18n } from "../../../i18n";
import { LocalNodeType } from "../../../sync/protocol";
import { draftSchema, useDraft, useViewState } from "../../../view-session";
import { BatchBar, SelectAllCheckbox } from "./-batch-bar";
import { FolderTree } from "./-folder-tree";
import { NodeComposer } from "./-node-composer";
import { NodeInspector, type NodeSaveInput } from "./-node-inspector";
import { NodeList } from "./-node-list";
import { type BookmarkTree, displayTitle } from "./-tree-model";

export interface LibrariesWorkspaceProps {
	tree: BookmarkTree;
	inVault: boolean;
	enrichingNodeId: string | null;
	folderId: string;
	selectedNodeId: string | null;
	showDeleted: boolean;
	starredOnly: boolean;
	busy: boolean;
	onOpenFolder: (folderId: string) => void;
	onSelectNode: (nodeId: string | null) => void;
	onShowDeletedChange: (showDeleted: boolean) => void;
	onStarredOnlyChange: (starredOnly: boolean) => void;
	/** Resolves to whether the node was created. */
	onCreateNode: (input: AppCoreCreateNodeInput) => Promise<boolean>;
	onSaveNode: (nodeId: string, input: NodeSaveInput) => void;
	onMoveNode: (nodeId: string, input: AppCoreMoveNodeInput) => void;
	onDeleteNode: (nodeId: string, recursive: boolean) => void;
	onRestoreNode: (nodeId: string, recursive: boolean) => void;
	/** Rejects with what to show. */
	onEnrichNode: (
		nodeId: string,
		input: AppCoreEnrichNodeInput,
	) => Promise<AppCoreEnrichNodeResponse>;
	/** Rejects with what to show. */
	onBatch: (
		nodeIds: string[],
		action: AppCoreBatchNodesAction,
	) => Promise<void>;
}

const composerSchema = draftSchema({
	type: type.enumerated(...Object.values(LocalNodeType), null),
	title: "string",
	url: "string",
});
const checkedSchema = type({ ids: "string[]", anchorId: "string|null" });
export function LibrariesWorkspace(props: LibrariesWorkspaceProps) {
	const { t } = useI18n();
	const composer = useDraft(() => ({
		key: "compose",
		schema: composerSchema,
		base: {
			type: null as AppCoreBookmarkNodeType | null,
			title: "",
			url: "",
		},
	}));
	const [composing, setComposing] = composer.field("type");
	const [draggingId, setDraggingId] = createSignal<string | null>(null);

	const path = createMemo(() => props.tree.pathTo(props.folderId));
	const folderName = createMemo(() => {
		const folder = path().at(-1);
		return folder ? displayTitle(folder, t) : t("libraries.thisFolder");
	});
	const children = createMemo(() => props.tree.childrenOf(props.folderId));
	const deletedCount = createMemo(
		() => children().filter((node) => node.isDeleted).length,
	);
	const visibleNodes = createMemo(() =>
		children().filter(
			(node) =>
				(props.showDeleted || !node.isDeleted) &&
				(!props.starredOnly || node.meta?.starred === true),
		),
	);
	const selectedNode = createMemo(() => props.tree.get(props.selectedNodeId));

	const nothingChecked = {
		ids: [] as string[],
		anchorId: null as string | null,
	};
	// Starts over in every folder, so nothing out of sight can be acted on.
	const [selection, setSelection] = useViewState(() => ({
		key: ["checked", props.folderId],
		initial: nothingChecked,
		schema: checkedSchema,
	}));
	const checkedIds = createMemo(
		(): ReadonlySet<string> => new Set(selection().ids),
	);
	const checkedNodes = createMemo(() =>
		visibleNodes().filter((node) => checkedIds().has(node.id)),
	);
	const clearSelection = () => setSelection(nothingChecked);
	const toggleChecked = (nodeId: string, range: boolean) => {
		const order = visibleNodes().map((node) => node.id);
		setSelection((current) => {
			const ids = new Set(current.ids);
			const checked = !ids.has(nodeId);
			const to = order.indexOf(nodeId);
			const from =
				range && current.anchorId ? order.indexOf(current.anchorId) : -1;
			for (const id of from < 0
				? [nodeId]
				: order.slice(Math.min(from, to), Math.max(from, to) + 1)) {
				if (checked) {
					ids.add(id);
				} else {
					ids.delete(id);
				}
			}
			return { ids: [...ids], anchorId: nodeId };
		});
	};

	const [scrolled, setScrolled] = useViewState(() => ({
		key: ["scroll", props.folderId],
		initial: 0,
		schema: type("number >= 0"),
	}));
	let list!: HTMLDivElement;
	createEffect(
		() => props.folderId,
		() => {
			list.scrollTop = untrack(scrolled);
		},
	);
	const rememberScroll = debounce(() => setScrolled(list.scrollTop), 200);
	onCleanup(rememberScroll.cancel);

	const dropInto = (parentId: string) => {
		const nodeId = draggingId();
		setDraggingId(null);
		if (nodeId && nodeId !== parentId) {
			props.onMoveNode(nodeId, { parentId });
		}
	};

	let workspace!: HTMLDivElement;
	onSettled(() => {
		const document = workspace.ownerDocument;
		const onKeyDown = (event: KeyboardEvent) => {
			if (
				document.querySelector("dialog[open]") ||
				(event.target instanceof HTMLElement &&
					event.target.closest(
						"input:not([type=checkbox]), textarea, select, [contenteditable]",
					))
			) {
				return;
			}
			if (event.key === "Escape" && checkedNodes().length > 0) {
				clearSelection();
			} else if (event.key === "Escape" && props.selectedNodeId) {
				props.onSelectNode(null);
			} else if (
				event.key === "n" &&
				!event.metaKey &&
				!event.ctrlKey &&
				!event.altKey
			) {
				event.preventDefault();
				setComposing("bookmark");
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
		};
	});

	return (
		<div ref={workspace} class="flex h-full min-h-0">
			<div class="side-pane">
				<FolderTree
					currentFolderId={props.folderId}
					draggingId={draggingId()}
					onDropInto={dropInto}
					onOpen={(folderId) => props.onOpenFolder(folderId)}
					tree={props.tree}
				/>
			</div>
			<div class="workspace-sheet relative flex flex-1">
				<div class="@container/list flex min-w-0 flex-1 flex-col">
					<div class="flex min-h-12 flex-none items-center gap-2 border-hairline border-b px-4 py-2">
						<Show when={visibleNodes().length > 0}>
							<SelectAllCheckbox
								checkedCount={checkedNodes().length}
								onChange={(checked) =>
									checked
										? setSelection({
												ids: visibleNodes().map((node) => node.id),
												anchorId: null,
											})
										: clearSelection()
								}
								totalCount={visibleNodes().length}
							/>
						</Show>
						<Show
							fallback={
								<BatchBar
									busy={props.busy}
									nodes={checkedNodes()}
									onBatch={async (action) => {
										await props.onBatch(
											checkedNodes().map((node) => node.id),
											action,
										);
										clearSelection();
									}}
									onClear={clearSelection}
									tree={props.tree}
								/>
							}
							when={checkedNodes().length === 0}
						>
							<div class="cluster">
								{" "}
								<nav aria-label={t("common.folderPath")} class="min-w-0">
									<ol class="flex items-center overflow-hidden">
										<For each={path()} keyed={(node) => node.id}>
											{(node, index) => (
												<li
													class={[
														"min-w-6 items-center",
														// Narrow lists keep the current folder and a way back to its parent.
														index() < path().length - 2
															? "hidden @min-[30rem]/list:flex"
															: "flex",
														{
															"min-w-0 flex-initial":
																index() === path().length - 1,
														},
													]}
												>
													<Show when={index() > 0}>
														<ChevronRight
															aria-hidden="true"
															class="mx-0.5 hidden size-3.5 flex-none opacity-50 @min-[30rem]/list:block"
														/>
													</Show>
													<Show
														fallback={
															<h2
																aria-current="page"
																class="truncate font-semibold"
															>
																{displayTitle(node(), t)}
															</h2>
														}
														when={index() < path().length - 1}
													>
														<button
															class="muted truncate rounded-field px-1 py-1 hover:text-ink hover:underline"
															onClick={() => props.onOpenFolder(node().id)}
															type="button"
														>
															<ChevronLeft
																aria-hidden="true"
																class="size-4 @min-[30rem]/list:hidden"
															/>
															<span class="sr-only @min-[30rem]/list:not-sr-only">
																{displayTitle(node(), t)}
															</span>
														</button>
													</Show>
												</li>
											)}
										</For>
									</ol>
								</nav>
								<button
									aria-label={t("common.folderDetails")}
									class="btn btn-ghost btn-square btn-sm"
									onClick={() => props.onSelectNode(props.folderId)}
									title={t("common.folderDetails")}
									type="button"
								>
									<PanelRight aria-hidden="true" class="size-4" />
								</button>
							</div>{" "}
							<div class="cluster ml-auto flex-none gap-2 pr-1 pl-2">
								<Show when={deletedCount() > 0}>
									<label class="flex flex-none items-center gap-1.5 text-[0.8125rem]">
										<input
											checked={props.showDeleted}
											class="checkbox checkbox-xs"
											onChange={(event) =>
												props.onShowDeletedChange(event.currentTarget.checked)
											}
											type="checkbox"
										/>
										{/* Narrow lists leave the width to the folder's name. */}
										<span
											aria-hidden="true"
											class="flex items-center gap-1 tabular-nums @min-[30rem]/list:hidden"
										>
											<Trash2 class="muted size-3.5" />
											{deletedCount()}
										</span>
										<span class="sr-only @min-[30rem]/list:not-sr-only">
											{t("libraries.countDeleted", { count: deletedCount() })}
										</span>
									</label>
								</Show>
								<StarToggle
									iconOnly
									label={t("libraries.starredOnly")}
									onChange={(starredOnly) =>
										props.onStarredOnlyChange(starredOnly)
									}
									pressed={props.starredOnly}
								/>
							</div>
							<button
								class="btn btn-tint btn-sm"
								onClick={() => setComposing("bookmark")}
								title={t("libraries.addABookmarkN")}
								type="button"
							>
								<Plus aria-hidden="true" class="size-4" />
								{t("libraries.add")}
							</button>
						</Show>
					</div>
					<Show when={composing()}>
						{(type) => (
							<NodeComposer
								busy={props.busy}
								folderName={folderName()}
								type={type()}
								onTypeChange={setComposing}
								title={composer.values().title}
								url={composer.values().url}
								onChange={composer.change}
								onClose={composer.reset}
								onCreate={(input) => props.onCreateNode(input)}
								parentId={props.folderId}
							/>
						)}
					</Show>
					<div
						class="min-h-0 flex-1 overflow-y-auto"
						onScroll={rememberScroll}
						ref={list}
					>
						<Show
							fallback={
								<Show
									fallback={
										<EmptyState
											actions={
												<button
													class="btn btn-sm"
													onClick={() => props.onStarredOnlyChange(false)}
													type="button"
												>
													{t("libraries.showEverything")}
												</button>
											}
											icon={<Star />}
											title={t("libraries.nothingStarredHere")}
										>
											{t("libraries.starItemDetailsListHere")}
										</EmptyState>
									}
									when={!props.starredOnly}
								>
									<EmptyState
										actions={
											<Show when={composing() === null}>
												<button
													class="btn btn-sm"
													onClick={() => setComposing("bookmark")}
													type="button"
												>
													{t("libraries.addABookmark")}
												</button>
												<button
													class="btn btn-ghost btn-sm"
													onClick={() => setComposing("folder")}
													type="button"
												>
													{t("libraries.addAFolder")}
												</button>
											</Show>
										}
										icon={<FolderOpen />}
										title={t("libraries.thisFolderIsEmpty")}
									>
										{t("libraries.addSomethingHereOrMove")}
									</EmptyState>
								</Show>
							}
							when={visibleNodes().length > 0}
						>
							<NodeList
								checkedIds={checkedIds()}
								draggingId={draggingId()}
								nodes={visibleNodes()}
								onDragChange={setDraggingId}
								onDropInto={dropInto}
								onOpenFolder={(folderId) => props.onOpenFolder(folderId)}
								onSelect={(nodeId) => props.onSelectNode(nodeId)}
								onToggleChecked={toggleChecked}
								selectedNodeId={props.selectedNodeId}
								tree={props.tree}
							/>
						</Show>
					</div>
				</div>
				<Show when={selectedNode()}>
					{(node) => (
						<div class="absolute inset-0 z-10 border-hairline bg-surface @min-[40rem]/page:left-auto @min-[40rem]/page:w-84 @min-[40rem]/page:border-l @min-[40rem]/page:shadow-popover @min-[64rem]/page:static @min-[64rem]/page:flex-none @min-[64rem]/page:shadow-none">
							<NodeInspector
								busy={props.busy}
								enrichingNodeId={props.enrichingNodeId}
								inVault={props.inVault}
								node={node()}
								onClose={() => props.onSelectNode(null)}
								onDelete={(nodeId, recursive) =>
									props.onDeleteNode(nodeId, recursive)
								}
								onEnrich={(nodeId, input) => props.onEnrichNode(nodeId, input)}
								onRestore={(nodeId, recursive) =>
									props.onRestoreNode(nodeId, recursive)
								}
								onSave={(nodeId, input) => props.onSaveNode(nodeId, input)}
								tree={props.tree}
							/>
						</div>
					)}
				</Show>
			</div>
		</div>
	);
}
