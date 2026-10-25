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
			<div class="@min-[52rem]/page:pt-4">
				<h3 class="font-semibold">{props.title}</h3>
				<Show when={props.description}>
					<p class="muted mt-1 text-[0.8125rem]">{props.description}</p>
				</Show>
			</div>
			<div class="surface flex min-w-0 flex-col gap-4 p-4 @min-[40rem]/page:p-5">
				{props.children}
			</div>
		</section>
	);
}
