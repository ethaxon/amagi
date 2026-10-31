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
		<div class="empty-state max-w-md page-gutter">
			<Show when={props.icon}>
				<div class="mb-4">
					<IconTile size="lg">{props.icon}</IconTile>
				</div>
			</Show>
			<p class="serif text-[1.375rem] leading-snug">{props.title}</p>
			<Show when={props.children}>
				<div class="muted mt-1">{props.children}</div>
			</Show>
			<Show when={props.actions}>
				<div class="mt-4 action-group">{props.actions}</div>
			</Show>
		</div>
	);
}
