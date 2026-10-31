import type { JSX } from "@solidjs/web";
import { createEffect, Show } from "solid-js";

export interface PageProps {
	title: string;
	/** Sits beside the title: the thing this page is currently scoped to. */
	context?: JSX.Element;
	/** Each child is one cluster; wrap buttons that belong together in `.cluster`. */
	actions?: JSX.Element;
	/** `fill` hands the remaining height to panes that scroll on their own. */
	layout?: "fill" | "scroll";
	/** Drops the visible title on narrow surfaces where the tab bar names it. */
	hideTitleWhenNarrow?: boolean;
	children?: JSX.Element;
}

export function Page(props: PageProps) {
	let section!: HTMLElement;
	createEffect(
		() => props.title,
		(title) => {
			section.ownerDocument.title = `${title} · Amagi`;
		},
	);

	return (
		<section ref={section} class="page">
			<header class="page-bar">
				<h1
					class={[
						"page-title",
						{
							"sr-only @min-[40rem]/page:not-sr-only":
								!!props.hideTitleWhenNarrow,
						},
					]}
				>
					{props.title}
				</h1>
				<div class="flex min-w-0 flex-1 items-center gap-2">
					{props.context}
				</div>
				<Show when={props.actions}>
					<div class="flex flex-none items-center gap-(--cluster-gap)">
						{props.actions}
					</div>
				</Show>
			</header>
			<div
				class={[
					"min-h-0 flex-1",
					props.layout === "fill"
						? "overflow-hidden"
						: "overflow-y-auto overscroll-contain",
				]}
			>
				{props.children}
			</div>
		</section>
	);
}
