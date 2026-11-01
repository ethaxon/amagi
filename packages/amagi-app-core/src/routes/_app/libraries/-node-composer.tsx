import { createSignal, onSettled, Show } from "solid-js";
import type {
	AppCoreBookmarkNodeType,
	AppCoreCreateNodeInput,
} from "../../../api-client";
import { normalizeUrlInput, urlHost } from "../../../bookmarks/url";
import { Field } from "../../../components/ui/field";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import { type SimpleMessageKey, useI18n } from "../../../i18n";

const nodeTypes: ReadonlyArray<{
	value: AppCoreBookmarkNodeType;
	label: SimpleMessageKey;
	add: SimpleMessageKey;
}> = [
	{
		value: "bookmark",
		label: "libraries.bookmark",
		add: "libraries.addBookmark",
	},
	{ value: "folder", label: "common.folder", add: "libraries.addFolder" },
	{
		value: "separator",
		label: "common.separator",
		add: "libraries.addSeparator",
	},
];

/** Inline entry row. Stays open after adding so several items can go in a row. */
export function NodeComposer(props: {
	parentId: string;
	folderName: string;
	type: AppCoreBookmarkNodeType;
	title: string;
	url: string;
	onTypeChange: (next: AppCoreBookmarkNodeType) => void;
	onChange: (patch: { title?: string; url?: string }) => void;
	busy: boolean;
	onCreate: (input: AppCoreCreateNodeInput) => Promise<boolean>;
	onClose: () => void;
}) {
	const { t } = useI18n();

	const [error, setError] = createSignal<string | null>(null);
	let form: HTMLFormElement | undefined;

	const focusFirst = () => {
		form?.querySelector<HTMLInputElement>("input[type=text]")?.focus();
	};
	onSettled(focusFirst);

	const submit = async () => {
		const nodeType = props.type;
		let normalizedUrl: string | undefined;
		if (nodeType === "bookmark") {
			const parsed = normalizeUrlInput(props.url);
			if (!parsed) {
				setError(t("common.enterWebAddressSuchExample"));
				return;
			}
			normalizedUrl = parsed;
		}
		const enteredTitle = props.title.trim();
		if (nodeType === "folder" && !enteredTitle) {
			setError(t("libraries.enterAFolderName"));
			return;
		}
		setError(null);
		const created = await props.onCreate({
			parentId: props.parentId,
			nodeType,
			title:
				enteredTitle || (normalizedUrl ? urlHost(normalizedUrl) : "Separator"),
			url: normalizedUrl,
		});
		if (created) {
			props.onChange({ url: "", title: "" });
			focusFirst();
		}
	};

	return (
		<form
			aria-label={t("libraries.addToFolder", { folder: props.folderName })}
			class="border-hairline border-b bg-surface-subtle px-4 py-3"
			onKeyDown={(event) => {
				if (event.key === "Escape") {
					event.stopPropagation();
					props.onClose();
				}
			}}
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
			ref={(element) => {
				form = element;
			}}
		>
			<div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
				<SegmentedControl
					legend={t("libraries.type")}
					name="composer-type"
					onChange={(next) => {
						props.onTypeChange(next);
						setError(null);
					}}
					options={nodeTypes.map(({ value, label }) => ({
						value,
						label: t(label),
					}))}
					value={props.type}
				/>
				<span class="muted min-w-0 truncate">
					{t("common.inPlace", { place: props.folderName })}
				</span>
			</div>
			<div class="grid gap-3 @min-[34rem]/list:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
				<Show when={props.type === "bookmark"}>
					<Field error={error()} for="composer-url" label={t("common.address")}>
						<input
							aria-describedby={error() ? "composer-url-error" : undefined}
							aria-invalid={error() ? "true" : "false"}
							autocomplete="off"
							class="input input-sm w-full font-mono"
							id="composer-url"
							onInput={(event) =>
								props.onChange({ url: event.currentTarget.value })
							}
							placeholder="example.org/page"
							spellcheck="false"
							type="text"
							value={props.url}
						/>
					</Field>
				</Show>
				<Show when={props.type !== "separator"}>
					<Field
						error={props.type === "folder" ? error() : null}
						for="composer-title"
						label={
							props.type === "folder"
								? t("libraries.folderName")
								: t("libraries.titleOptional")
						}
					>
						<input
							autocomplete="off"
							class="input input-sm w-full"
							id="composer-title"
							onInput={(event) =>
								props.onChange({ title: event.currentTarget.value })
							}
							type="text"
							value={props.title}
						/>
					</Field>
				</Show>
			</div>
			<div class="mt-3 action-group">
				<button
					class="btn btn-primary btn-sm"
					disabled={props.busy}
					type="submit"
				>
					{t(
						nodeTypes.find((option) => option.value === props.type)?.add ??
							"libraries.addBookmark",
					)}
				</button>
				<button
					class="btn btn-ghost btn-sm"
					onClick={() => props.onClose()}
					type="button"
				>
					{t("common.finish")}
				</button>
			</div>
		</form>
	);
}
