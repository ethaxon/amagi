import { For } from "solid-js";

/** One choice out of a few short ones, as a radio group. */
export function SegmentedControl<Value extends string>(props: {
	legend: string;
	/** Shows the legend as a field label; otherwise only assistive tech reads it. */
	showLegend?: boolean;
	name: string;
	value: Value;
	options: ReadonlyArray<{ value: Value; label: string; disabled?: boolean }>;
	/** Id of the text that explains the choice. */
	describedBy?: string;
	onChange: (value: Value) => void;
}) {
	return (
		<fieldset aria-describedby={props.describedBy} class="min-w-0">
			<legend class={props.showLegend ? "field-label" : "sr-only"}>
				{props.legend}
			</legend>
			<div class="segmented">
				<For each={props.options}>
					{(option) => (
						<label>
							<input
								checked={props.value === option.value}
								class="sr-only"
								disabled={option.disabled}
								name={props.name}
								onChange={() => props.onChange(option.value)}
								type="radio"
								value={option.value}
							/>
							{option.label}
						</label>
					)}
				</For>
			</div>
		</fieldset>
	);
}
