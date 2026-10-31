import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

/** One setting: what it is on the left, its controls on the right. */
export function SettingRow(props: {
	title: string;
	description?: JSX.Element;
	section: string;
	children?: JSX.Element;
}) {
	return (
		<section class="setting-row" data-section={props.section}>
			<div class="@min-[52rem]/page:pt-(--panel-padding)">
				<h3 class="font-semibold">{props.title}</h3>
				<Show when={props.description}>
					<p class="caption">{props.description}</p>
				</Show>
			</div>
			<div class="surface min-w-0 form-stack panel-padding">
				{props.children}
			</div>
		</section>
	);
}
