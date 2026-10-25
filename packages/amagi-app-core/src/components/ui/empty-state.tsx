import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { IconTile } from "./icon-tile";

export function EmptyState(props: {
	title: string;
	/** A bare icon; it is framed in a tile. */
	icon?: JSX.Element;
	children?: JSX.Element;
	actions?: JSX.Element;
}) {
	return (
		<div class="max-w-md px-4 py-8 @min-[40rem]/page:px-6 @min-[40rem]/page:py-12">
			<Show when={props.icon}>
				<div class="mb-4">
					<IconTile size="lg">{props.icon}</IconTile>
				</div>
			</Show>
			<p class="serif text-[1.375rem] leading-snug">{props.title}</p>
			<Show when={props.children}>
				<div class="muted mt-1.5">{props.children}</div>
			</Show>
			<Show when={props.actions}>
				<div class="mt-5 flex flex-wrap gap-2">{props.actions}</div>
			</Show>
		</div>
	);
}
