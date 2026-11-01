import ArrowUpRight from "@lucide/solid/icons/arrow-up-right";
import PanelRight from "@lucide/solid/icons/panel-right";
import {
	createMemo,
	createProjection,
	createSignal,
	For,
	Show,
} from "solid-js";
import type { AppCoreBookmarkNodeView } from "../../../api-client";
import { urlHost } from "../../../bookmarks/url";
import { useI18n } from "../../../i18n";
import { NodeTile } from "./-node-glyph";
import { StarMark, TagLine } from "./-node-meta";
import { type BookmarkTree, displayTitle } from "./-tree-model";

export function NodeList(props: {
	tree: BookmarkTree;
	nodes: readonly AppCoreBookmarkNodeView[];
	selectedNodeId: string | null;
	checkedIds: ReadonlySet<string>;
	/** With `range`, everything from the last toggled item up to this one. */
	onToggleChecked: (nodeId: string, range: boolean) => void;
	draggingId: string | null;
	onDragChange: (nodeId: string | null) => void;
	onDropInto: (folderId: string) => void;
	onOpenFolder: (folderId: string) => void;
	onSelect: (nodeId: string) => void;
}) {
	const { t, formatDate } = useI18n();
	const [dropTargetId, setDropTargetId] = createSignal<string | null>(null);

	let previousSelectedId: string | null = null;
	const selectedMap = createProjection<Record<string, boolean>>((draft) => {
		const next = props.selectedNodeId;
		if (previousSelectedId !== null && previousSelectedId !== next) {
			delete draft[previousSelectedId];
		}
		if (next !== null) {
			draft[next] = true;
		}
		previousSelectedId = next;
	}, {});

	let previousDropTargetId: string | null = null;
	const dropTargetMap = createProjection<Record<string, boolean>>((draft) => {
		const next = dropTargetId();
		if (previousDropTargetId !== null && previousDropTargetId !== next) {
			delete draft[previousDropTargetId];
		}
		if (next !== null) {
			draft[next] = true;
		}
		previousDropTargetId = next;
	}, {});

	return (
		<ul
			aria-label={t("libraries.folderContents")}
			class="p-2"
			onKeyDown={(event) => {
				if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
					return;
				}
				const buttons = Array.from(
					event.currentTarget.querySelectorAll<HTMLElement>("[data-node]"),
				);
				const index = buttons.indexOf(
					event.currentTarget.ownerDocument.activeElement as HTMLElement,
				);
				const next = buttons[index + (event.key === "ArrowDown" ? 1 : -1)];
				if (index >= 0 && next) {
					event.preventDefault();
					next.focus();
				}
			}}
		>
			<For each={props.nodes} keyed={(node) => node.id}>
				{(node) => {
					const selected = () => Boolean(selectedMap[node().id]);
					const isDropTarget = () => Boolean(dropTargetMap[node().id]);
					const checked = createMemo(() => props.checkedIds.has(node().id));
					const isLiveFolder = () =>
						node().nodeType === "folder" && !node().isDeleted;
					const acceptsDrop = () =>
						isLiveFolder() &&
						props.draggingId !== null &&
						!props.tree.isWithin(node().id, props.draggingId);
					return (
						<li
							class="row pr-1 [content-visibility:auto] [contain-intrinsic-size:auto_2.25rem]"
							data-checked={checked() ? "true" : undefined}
							data-drop={isDropTarget() ? "true" : undefined}
							data-selected={selected() ? "true" : undefined}
							draggable={node().isDeleted ? "false" : "true"}
							onDragEnd={() => props.onDragChange(null)}
							onDragLeave={() => setDropTargetId(null)}
							onDragOver={(event) => {
								if (acceptsDrop()) {
									event.preventDefault();
									setDropTargetId(node().id);
								}
							}}
							onDragStart={(event) => {
								event.dataTransfer?.setData("text/plain", node().url ?? "");
								if (event.dataTransfer) {
									event.dataTransfer.effectAllowed = "move";
								}
								props.onDragChange(node().id);
							}}
							onDrop={(event) => {
								event.preventDefault();
								setDropTargetId(null);
								props.onDropInto(node().id);
							}}
						>
							<label class="flex flex-none cursor-pointer items-center self-stretch px-2">
								<input
									aria-label={t("libraries.selectName", {
										name:
											node().nodeType === "separator"
												? t("libraries.separator")
												: displayTitle(node(), t),
									})}
									checked={checked()}
									class="checkbox checkbox-xs"
									onClick={(event) =>
										props.onToggleChecked(node().id, event.shiftKey)
									}
									type="checkbox"
								/>
							</label>
							<button
								aria-current={selected() ? "true" : undefined}
								class="flex min-h-(--row-height) min-w-0 flex-1 items-center gap-2.5 rounded-field pr-2 text-left"
								data-node={node().id}
								onClick={() => {
									if (isLiveFolder()) {
										props.onOpenFolder(node().id);
									} else {
										props.onSelect(node().id);
									}
								}}
								type="button"
							>
								<Show when={node().nodeType !== "separator"}>
									<NodeTile
										faviconAssetId={node().meta?.faviconAssetId}
										type={node().nodeType}
										url={node().url}
									/>
								</Show>
								<Show
									fallback={
										<span class="flex min-w-0 flex-1 items-center">
											<span class="sr-only">{t("common.separator")}</span>
											<span class="h-px flex-1 bg-hairline" />
										</span>
									}
									when={node().nodeType !== "separator"}
								>
									<span class="entry-line">
										<span class="entry-name">
											<span
												class={[
													"min-w-0 truncate",
													{ "line-through opacity-70": node().isDeleted },
												]}
												title={displayTitle(node(), t)}
											>
												{displayTitle(node(), t)}
											</span>
											<StarMark node={node()} />
											<Show when={node().isDeleted}>
												<span class="flex-none text-error text-xs">
													{t("libraries.deleted")}
												</span>
											</Show>
										</span>
										<Show when={node().nodeType === "bookmark"}>
											<span class="entry-place font-mono">
												{urlHost(node().url)}
											</span>
										</Show>
										<Show when={isLiveFolder()}>
											<span class="entry-count">
												{t("libraries.countInside", {
													count: props.tree.countLiveDescendants(node().id),
												})}
											</span>
										</Show>
										<TagLine class="entry-tags" node={node()} />
										<span class="entry-date">
											{formatDate(node().updatedAt)}
										</span>
									</span>
								</Show>
							</button>
							<Show when={isLiveFolder()}>
								<button
									aria-label={t("libraries.editFolderName", {
										name: displayTitle(node(), t),
									})}
									class="row-action btn btn-ghost btn-square btn-sm"
									onClick={() => props.onSelect(node().id)}
									title={t("libraries.editFolder")}
									type="button"
								>
									<PanelRight aria-hidden="true" class="size-4" />
								</button>
							</Show>
							<Show
								when={
									node().nodeType === "bookmark"
										? openableUrl(node().url)
										: null
								}
							>
								{(url) => (
									<a
										aria-label={t("libraries.openNameNewTab", {
											name: displayTitle(node(), t),
										})}
										class="row-action btn btn-ghost btn-square btn-sm"
										href={url()}
										rel="noreferrer noopener"
										target="_blank"
										title={t("libraries.openInANewTab")}
									>
										<ArrowUpRight aria-hidden="true" class="size-4" />
									</a>
								)}
							</Show>
						</li>
					);
				}}
			</For>
		</ul>
	);
}

/** Bookmarks may hold bookmarklets; only plain web links become anchors. */
function openableUrl(url: string | null): string | null {
	return url && /^https?:\/\//i.test(url) ? url : null;
}
