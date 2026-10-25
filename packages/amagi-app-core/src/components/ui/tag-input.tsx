import X from "@lucide/solid/icons/x";
import { For } from "solid-js";
import { useI18n } from "../../i18n";

/**
 * Tags as removable chips around a text box. Enter, a comma, or leaving the box
 * adds what was typed, so a half-entered tag is not lost to the next click.
 */
export function TagInput(props: {
	id: string;
	tags: readonly string[];
	placeholder?: string;
	disabled?: boolean;
	class?: string;
	/** An updater, because `tags` may lag behind a change still being stored. */
	onChange: (update: (tags: readonly string[]) => string[]) => void;
}) {
	const { t } = useI18n();
	const add = (values: readonly string[]) => {
		const added = normalizeTags(values);
		if (added.length > 0) {
			props.onChange((tags) => normalizeTags([...tags, ...added]));
		}
	};

	return (
		<div
			class={["tag-input", props.class]}
			data-disabled={props.disabled ? "true" : undefined}
		>
			<For each={props.tags}>
				{(tag) => (
					<span class="tag-chip">
						<span class="truncate">{tag}</span>
						<button
							aria-label={t("common.removeTagTag", { tag })}
							disabled={props.disabled}
							onClick={() =>
								props.onChange((tags) => tags.filter((entry) => entry !== tag))
							}
							type="button"
						>
							<X aria-hidden="true" class="size-3" />
						</button>
					</span>
				)}
			</For>
			<input
				autocapitalize="off"
				autocomplete="off"
				disabled={props.disabled}
				id={props.id}
				onBlur={(event) => {
					add([event.currentTarget.value]);
					event.currentTarget.value = "";
				}}
				onInput={(event) => {
					const value = event.currentTarget.value;
					const parts = value.split(/[,，]/);
					// Rewriting the box would break an input method mid-composition.
					if (parts.length > 1 && !event.isComposing) {
						event.currentTarget.value = parts.at(-1) ?? "";
						add(parts.slice(0, -1));
					}
				}}
				onKeyDown={(event) => {
					if (event.isComposing) {
						return;
					}
					const { value } = event.currentTarget;
					if (event.key === "Enter" && value.trim()) {
						event.preventDefault();
						add([value]);
						event.currentTarget.value = "";
					} else if (
						event.key === "Backspace" &&
						value === "" &&
						props.tags.length > 0
					) {
						props.onChange((tags) => tags.slice(0, -1));
					}
				}}
				placeholder={props.tags.length === 0 ? props.placeholder : undefined}
				spellcheck="false"
				type="text"
			/>
		</div>
	);
}

/** Matches what the server stores: trimmed, lowercase, each once, in order. */
export function normalizeTags(values: readonly string[]): string[] {
	return [
		...new Set(
			values.map((value) => value.trim().toLowerCase()).filter(Boolean),
		),
	];
}
