import Info from "@lucide/solid/icons/info";
import TriangleAlert from "@lucide/solid/icons/triangle-exclamation-point";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

export const NoticeTone = {
	Info: "info",
	Warning: "warning",
	Error: "error",
} as const;

export type NoticeTone = (typeof NoticeTone)[keyof typeof NoticeTone];

const noticeWash: Record<NoticeTone, string> = {
	[NoticeTone.Info]: "wash-seafoam",
	[NoticeTone.Warning]: "wash-brass",
	[NoticeTone.Error]: "wash-brick",
};

export function Notice(props: {
	tone: NoticeTone;
	title?: string;
	actions?: JSX.Element;
	children?: JSX.Element;
	section?: string;
}) {
	return (
		<div
			class="notice"
			data-section={props.section}
			role={props.tone === NoticeTone.Error ? "alert" : "status"}
			style={{
				"--notice-color": `var(--color-${props.tone})`,
				"--notice-wash": `var(--color-${noticeWash[props.tone]})`,
			}}
		>
			<span aria-hidden="true" class="notice-icon">
				<Show
					fallback={<TriangleAlert />}
					when={props.tone === NoticeTone.Info}
				>
					<Info />
				</Show>
			</span>
			<div class="min-w-0 flex-1 break-words pt-px">
				<Show when={props.title}>
					<p class="font-semibold">{props.title}</p>
				</Show>
				{props.children}
			</div>
			<Show when={props.actions}>
				<div class="flex flex-none gap-1.5">{props.actions}</div>
			</Show>
		</div>
	);
}
