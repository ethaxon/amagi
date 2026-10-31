import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

/** Labelled control. `for` must match the id of the control in `children`. */
export function Field(props: {
	for: string;
	label: string;
	hint?: JSX.Element;
	error?: string | null;
	/** Places the field in its row. */
	class?: string;
	children?: JSX.Element;
}) {
	return (
		<div class={["min-w-0", props.class]}>
			<label class="field-label" for={props.for}>
				{props.label}
			</label>
			{props.children}
			<Show when={props.hint}>
				<p class="caption" id={`${props.for}-hint`}>
					{props.hint}
				</p>
			</Show>
			<Show when={props.error}>
				<p class="caption text-error" id={`${props.for}-error`} role="alert">
					{props.error}
				</p>
			</Show>
		</div>
	);
}

export function CheckboxField(props: {
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
}) {
	return (
		<label class="flex w-fit max-w-full items-center gap-(--action-gap)">
			<input
				class="checkbox checkbox-sm flex-none"
				type="checkbox"
				checked={props.checked}
				onChange={(event) => props.onChange(event.currentTarget.checked)}
			/>
			<span class="min-w-0 break-words">{props.label}</span>
		</label>
	);
}
