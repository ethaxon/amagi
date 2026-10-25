import { Show } from "solid-js";

/** Full-surface state for moments when the shell itself cannot render yet. */
export function BootScreen(props: {
	title: string;
	message?: string;
	failed?: boolean;
}) {
	return (
		<div
			class="flex h-full min-h-60 items-center justify-center p-6"
			role={props.failed ? "alert" : "status"}
		>
			<div class="w-full max-w-md">
				<h1 class={["serif text-2xl", { "text-error": !!props.failed }]}>
					{props.title}
				</h1>
				<Show when={props.message}>
					<p class="muted mt-1 break-words">{props.message}</p>
				</Show>
			</div>
		</div>
	);
}
