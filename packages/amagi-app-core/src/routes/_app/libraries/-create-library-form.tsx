import { onSettled, Show } from "solid-js";
import { Field } from "../../../components/ui/field";
import { useI18n } from "../../../i18n";
import { draftSchema, useDraft } from "../../../view-session";

export function CreateLibraryForm(props: {
	busy: boolean;
	label?: string;
	hint?: string;
	submitLabel?: string;
	error?: string | null;
	onCreate: (name: string) => void;
	onCancel?: (() => void) | undefined;
}) {
	const { t } = useI18n();
	const [name, setName] = useDraft(() => ({
		key: "create",
		schema: draftSchema({ name: "string" }),
		base: { name: "" },
	})).field("name");

	let nameInput!: HTMLInputElement;
	// On a page `autofocus` only counts while the document loads; a dialog uses it.
	onSettled(() => nameInput.focus());

	return (
		<form
			class="form-stack"
			onSubmit={(event) => {
				event.preventDefault();
				const trimmed = name().trim();
				if (trimmed) {
					props.onCreate(trimmed);
				}
			}}
		>
			<Field
				error={props.error ?? null}
				for="library-name"
				hint={props.hint ?? t("libraries.librarySeparateBookmarkTreeOwn")}
				label={props.label ?? t("libraries.libraryName")}
			>
				<input
					aria-describedby="library-name-hint"
					autocomplete="off"
					autofocus
					ref={nameInput}
					class="input w-full"
					id="library-name"
					onInput={(event) => setName(event.currentTarget.value)}
					type="text"
					value={name()}
				/>
			</Field>
			<div class="action-group">
				<button
					class="btn btn-primary btn-sm"
					disabled={props.busy || name().trim().length === 0}
					type="submit"
				>
					{props.submitLabel ?? t("libraries.createLibrary")}
				</button>
				<Show when={props.onCancel}>
					{(onCancel) => (
						<button
							class="btn btn-ghost btn-sm"
							onClick={() => onCancel()()}
							type="button"
						>
							{t("common.cancel")}
						</button>
					)}
				</Show>
			</div>
		</form>
	);
}
