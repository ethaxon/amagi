import ChevronRight from "@lucide/solid/icons/chevron-right";
import {
	createMemo,
	createProjection,
	createSignal,
	For,
	Show,
} from "solid-js";
import { useI18n } from "../../../i18n";
import { FolderGlyph } from "./-node-glyph";
import { type BookmarkTree, displayTitle, type FolderRow } from "./-tree-model";

export function FolderTree(props: {
	tree: BookmarkTree;
	currentFolderId: string;
	draggingId: string | null;
	onOpen: (folderId: string) => void;
	onDropInto: (folderId: string) => void;
}) {
	const { t } = useI18n();
	const [overrides, setOverrides] = createSignal<ReadonlyMap<string, boolean>>(
		new Map(),
	);
	const [dropTargetId, setDropTargetId] = createSignal<string | null>(null);
	let list: HTMLElement | undefined;

	let previousFolderId: string | null = null;
	const currentFolderMap = createProjection<Record<string, boolean>>(
		(draft) => {
			const next = props.currentFolderId;
			if (previousFolderId !== null && previousFolderId !== next) {
				delete draft[previousFolderId];
			}
			if (next) {
				draft[next] = true;
			}
			previousFolderId = next || null;
		},
		{},
	);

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

	const currentPath = createMemo(
		() =>
			new Set(
				props.tree
					.pathTo(props.currentFolderId)
					.slice(0, -1)
					.map((node) => node.id),
			),
	);
	const rows = createMemo(() =>
		props.tree.folderRows(
			(id, depth) =>
				overrides().get(id) ?? (depth === 0 || currentPath().has(id)),
		),
	);

	const setExpanded = (id: string, expanded: boolean) => {
		setOverrides((current) => new Map(current).set(id, expanded));
	};

	const focusRow = (id: string) => {
		list?.querySelector<HTMLElement>(`[data-folder="${id}"]`)?.focus();
	};

	const onKeyDown = (event: KeyboardEvent, row: FolderRow) => {
		const all = rows();
		const index = all.findIndex((entry) => entry.node.id === row.node.id);
		const move = (target: FolderRow | undefined) => {
			if (target) {
				focusRow(target.node.id);
				props.onOpen(target.node.id);
			}
		};
		switch (event.key) {
			case "ArrowDown":
				move(all[index + 1]);
				break;
			case "ArrowUp":
				move(all[index - 1]);
				break;
			case "Home":
				move(all[0]);
				break;
			case "End":
				move(all.at(-1));
				break;
			case "ArrowRight":
				if (row.hasChildren && !row.expanded) {
					setExpanded(row.node.id, true);
				} else if (row.expanded) {
					move(all[index + 1]);
				}
				break;
			case "ArrowLeft":
				if (row.expanded) {
					setExpanded(row.node.id, false);
				} else {
					move(all.find((entry) => entry.node.id === row.node.parentId));
				}
				break;
			default:
				return;
		}
		event.preventDefault();
	};

	return (
		<div
			aria-label={t("libraries.folders")}
			class="p-2"
			ref={(element) => {
				list = element;
			}}
			role="tree"
		>
			<For each={rows()} keyed={(row) => row.node.id}>
				{(row) => {
					const current = () => Boolean(currentFolderMap[row().node.id]);
					const isDropTarget = () => Boolean(dropTargetMap[row().node.id]);
					const acceptsDrop = () =>
						props.draggingId !== null &&
						!props.tree.isWithin(row().node.id, props.draggingId) &&
						props.tree.get(props.draggingId)?.parentId !== row().node.id;
					return (
						// biome-ignore lint/a11y/useFocusableInteractive: roving tabindex below
						<div
							aria-expanded={
								row().hasChildren
									? row().expanded
										? "true"
										: "false"
									: undefined
							}
							aria-level={row().depth + 1}
							aria-selected={current() ? "true" : "false"}
							class="row cursor-pointer pr-2"
							data-drop={isDropTarget() ? "true" : undefined}
							data-folder={row().node.id}
							data-selected={current() ? "true" : undefined}
							onClick={() => props.onOpen(row().node.id)}
							onDragLeave={() => setDropTargetId(null)}
							onDragOver={(event) => {
								if (acceptsDrop()) {
									event.preventDefault();
									setDropTargetId(row().node.id);
								}
							}}
							onDrop={(event) => {
								event.preventDefault();
								setDropTargetId(null);
								props.onDropInto(row().node.id);
							}}
							onKeyDown={(event) => onKeyDown(event, row())}
							role="treeitem"
							style={{ "padding-inline-start": `${row().depth * 0.875}rem` }}
							tabindex={current() ? 0 : -1}
						>
							<button
								aria-label={
									row().expanded
										? t("libraries.collapse")
										: t("libraries.expand")
								}
								class="disclosure flex size-7 flex-none items-center justify-center"
								onClick={(event) => {
									if (row().hasChildren) {
										event.stopPropagation();
										setExpanded(row().node.id, !row().expanded);
									}
								}}
								tabindex={-1}
								type="button"
							>
								<Show when={row().hasChildren}>
									<span
										class="transition-transform duration-150"
										style={{
											transform: row().expanded ? "rotate(90deg)" : "none",
										}}
									>
										<ChevronRight aria-hidden="true" class="size-3.5" />
									</span>
								</Show>
							</button>
							<FolderGlyph open={row().expanded || current()} />
							<span
								class={["ml-2 truncate", { "font-semibold": current() }]}
								title={displayTitle(row().node, t)}
							>
								{displayTitle(row().node, t)}
							</span>
						</div>
					);
				}}
			</For>
		</div>
	);
}
