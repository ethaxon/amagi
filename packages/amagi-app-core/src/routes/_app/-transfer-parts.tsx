import ChevronRight from "@lucide/solid/icons/chevron-right";
import { For, Show } from "solid-js";
import { Field } from "../../components/ui/field";
import { useI18n } from "../../i18n";
import { type BookmarkTree, displayTitle } from "./libraries/-tree-model";

export function FolderField(props: {
	id: string;
	label: string;
	tree: BookmarkTree;
	value: string;
	onChange: (folderId: string) => void;
}) {
	const { t } = useI18n();
	return (
		<Field for={props.id} label={props.label}>
			<select
				class="select w-full"
				id={props.id}
				onChange={(event) => props.onChange(event.currentTarget.value)}
				value={props.value}
			>
				<Show when={!props.value}>
					<option disabled value="">
						{t("transfer.folderMissing")}
					</option>
				</Show>
				<For
					each={props.tree.folderRows(() => true)}
					keyed={(row) => row.node.id}
				>
					{(row) => (
						<option value={row().node.id}>
							{`${" ".repeat(row().depth)}${displayTitle(row().node, t)}`}
						</option>
					)}
				</For>
			</select>
		</Field>
	);
}

export function Exclusions(props: {
	idPrefix: string;
	paths: string;
	titles: string;
	onPathsChange: (value: string) => void;
	onTitlesChange: (value: string) => void;
}) {
	const { t } = useI18n();
	return (
		<details class="group">
			<summary class="-ml-1 flex w-fit list-none items-center gap-1 rounded-field px-1 text-[0.8125rem]">
				<ChevronRight
					aria-hidden="true"
					class="muted size-3.5 transition-transform duration-150 group-open:rotate-90"
				/>
				{t("transfer.leaveFoldersOut")}
			</summary>
			<div class="control-stack pt-3">
				<p class="muted text-[0.8125rem]">
					{t("transfer.onePerLineOrSeparated")}
				</p>
				<Field
					for={`${props.idPrefix}-exclude-paths`}
					label={t("transfer.folderPaths")}
				>
					<textarea
						class="textarea min-h-14 w-full font-mono text-[0.8125rem]"
						id={`${props.idPrefix}-exclude-paths`}
						onInput={(event) => props.onPathsChange(event.currentTarget.value)}
						placeholder="Bookmarks bar/Archive"
						rows={2}
						spellcheck="false"
						value={props.paths}
					/>
				</Field>
				<Field
					for={`${props.idPrefix}-exclude-titles`}
					label={t("transfer.folderNames")}
				>
					<textarea
						class="textarea min-h-14 w-full"
						id={`${props.idPrefix}-exclude-titles`}
						onInput={(event) => props.onTitlesChange(event.currentTarget.value)}
						placeholder={t("transfer.private")}
						rows={2}
						spellcheck="false"
						value={props.titles}
					/>
				</Field>
			</div>
		</details>
	);
}

/** Shown inside the dialog, which covers toasts. */
