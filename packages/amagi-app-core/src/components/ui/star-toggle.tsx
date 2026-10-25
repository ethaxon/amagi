import Star from "@lucide/solid/icons/star";
import { Show } from "solid-js";

/** A star that is on or off. Its label stays the same; `aria-pressed` carries the state. */
export function StarToggle(props: {
	pressed: boolean;
	label: string;
	/** Shows the icon alone; the label is then only a tooltip and accessible name. */
	iconOnly?: boolean;
	size?: "sm" | "md";
	disabled?: boolean;
	onChange: (pressed: boolean) => void;
}) {
	return (
		<button
			aria-label={props.label}
			aria-pressed={props.pressed ? "true" : "false"}
			class={[
				"btn star-toggle",
				{
					"btn-sm": props.size !== "md",
					"btn-ghost btn-square": !!props.iconOnly,
				},
			]}
			disabled={props.disabled}
			onClick={() => props.onChange(!props.pressed)}
			title={props.label}
			type="button"
		>
			<Star aria-hidden="true" class="size-4" />
			<Show when={!props.iconOnly}>{props.label}</Show>
		</button>
	);
}
