import { createSignal } from "solid-js";
import { Field } from "../../../components/ui/field";
import { useI18n } from "../../../i18n";

export function CreateLibraryForm(props: {
	busy: boolean;
	label?: string;
	hint?: string;
	submitLabel?: string;
	error?: string | null;
	onCreate: (name: string) => void;
}) {
	const { t } = useI18n();
	const [name, setName] = createSignal("");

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
					class="input w-full"
					id="library-name"
					onInput={(event) => setName(event.currentTarget.value)}
					type="text"
					value={name()}
				/>
			</Field>
			<button
				class="btn btn-primary btn-sm"
				disabled={props.busy || name().trim().length === 0}
				type="submit"
			>
				{props.submitLabel ?? t("libraries.createLibrary")}
			</button>
		</form>
	);
}
