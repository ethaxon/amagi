import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

/** Labelled control. `for` must match the id of the control in `children`. */
export function Field(props: {
	for: string;
	label: string;
	hint?: JSX.Element;
	error?: string | null;
	children?: JSX.Element;
}) {
	return (
		<div class="min-w-0">
			<label class="field-label" for={props.for}>
				{props.label}
			</label>
			{props.children}
			<Show when={props.hint}>
				<p class="muted mt-1 text-[0.8125rem]" id={`${props.for}-hint`}>
					{props.hint}
				</p>
			</Show>
			<Show when={props.error}>
				<p
					class="mt-1 text-[0.8125rem] text-error"
					id={`${props.for}-error`}
					role="alert"
				>
					{props.error}
				</p>
			</Show>
		</div>
	);
}
