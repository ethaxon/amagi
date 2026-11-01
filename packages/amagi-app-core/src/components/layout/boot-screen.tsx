import { Show } from "solid-js";

/**
 * Full-surface state for moments when the shell itself cannot render yet. A
 * spinner rather than a skeleton: which page opens is not known by then.
 */
export function BootScreen(props: {
	/** What is being waited for, when it is more than the app itself. */
	title?: string;
	message?: string;
	failed?: boolean;
}) {
	return (
		<Show
			fallback={
				<div
					aria-label={props.title ?? "Opening Amagi"}
					class="relative grid h-full min-h-60 place-items-center p-6"
					role="status"
				>
					<div class="size-7 animate-spin rounded-full border-2 border-current/20 border-t-current" />
					<Show when={props.title}>
						{/* Below the center, so that the spinner is where it is without a title. */}
						<p class="muted absolute inset-x-6 top-1/2 mt-8 text-center">
							{props.title}
						</p>
					</Show>
				</div>
			}
			when={props.failed}
		>
			<div
				class="flex h-full min-h-60 items-center justify-center p-6"
				role="alert"
			>
				<div class="w-full max-w-md">
					<h1 class="serif text-2xl text-error">{props.title}</h1>
					<Show when={props.message}>
						<p class="muted mt-1 break-words">{props.message}</p>
					</Show>
				</div>
			</div>
		</Show>
	);
}
