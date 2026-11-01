import Trash2 from "@lucide/solid/icons/trash";
import X from "@lucide/solid/icons/x";
import type { JSX } from "@solidjs/web";
import { createEffect, createUniqueId, Show, untrack } from "solid-js";
import { useI18n } from "../../i18n";
import { IconTile, IconTileTone } from "./icon-tile";

/** What closes a dialog besides its own buttons; the values of `closedby`. */
export const DialogClosedBy = {
	/** The backdrop and Escape. */
	Any: "any",
	/** Escape only: people leave for another app here and click their way back. */
	CloseRequest: "closerequest",
	/** Nothing else: what it shows cannot be shown again. */
	None: "none",
} as const;

export type DialogClosedBy =
	(typeof DialogClosedBy)[keyof typeof DialogClosedBy];

export interface DialogProps {
	open: boolean;
	title: string;
	onClose: () => void;
	/** Defaults to `Any`. */
	closedBy?: DialogClosedBy;
	/** A framed icon beside the title. */
	icon?: JSX.Element;
	/** Room for a list instead of a short form. */
	wide?: boolean;
	children?: JSX.Element;
}

/** Native modal dialog, so focus trapping and Esc come from the platform. */
export function Dialog(props: DialogProps) {
	const { t } = useI18n();
	const titleId = createUniqueId();
	let element: HTMLDialogElement | undefined;

	createEffect(
		() => props.open,
		(open) => {
			if (!element || element.open === open) {
				return;
			}
			if (open) {
				element.showModal();
			} else {
				element.close();
			}
		},
	);

	return (
		<dialog
			aria-labelledby={titleId}
			class="modal"
			closedby={
				props.closedBy === DialogClosedBy.None
					? DialogClosedBy.None
					: DialogClosedBy.CloseRequest
			}
			onCancel={(event) => {
				// For browsers without `closedby`.
				if (props.closedBy === DialogClosedBy.None) {
					event.preventDefault();
				}
			}}
			onKeyDown={(event) => {
				// They honour that only once in a row, so a second Escape would close it.
				if (event.key === "Escape" && props.closedBy === DialogClosedBy.None) {
					event.preventDefault();
				}
			}}
			onClose={() => {
				// `close()` above can dispatch this event inside the effect.
				if (untrack(() => props.open)) {
					props.onClose();
				}
			}}
			ref={(next) => {
				element = next;
			}}
		>
			<Show when={props.open}>
				<div
					class={[
						"modal-box @container/dialog p-(--panel-padding)",
						props.wide ? "max-w-2xl" : "max-w-md",
					]}
				>
					<div class="flex items-start gap-3">
						{props.icon}
						<h2
							class="serif min-w-0 flex-1 wrap-break-word text-[1.375rem] leading-snug"
							id={titleId}
						>
							{props.title}
						</h2>
						<button
							aria-label={t("common.close")}
							class="btn btn-ghost btn-square btn-sm -mt-0.5 -mr-1.5 flex-none"
							onClick={() => props.onClose()}
							type="button"
						>
							<X aria-hidden="true" class="size-4" />
						</button>
					</div>
					<div class="mt-4">{props.children}</div>
				</div>
			</Show>
			<Show
				when={(props.closedBy ?? DialogClosedBy.Any) === DialogClosedBy.Any}
			>
				<form class="modal-backdrop" method="dialog">
					<button tabindex={-1} type="submit">
						{t("common.dismiss")}
					</button>
				</form>
			</Show>
		</dialog>
	);
}

export function ConfirmDialog(props: {
	open: boolean;
	title: string;
	confirmLabel: string;
	destructive?: boolean;
	/** Already confirmed; what was asked for is under way. */
	busy?: boolean;
	closedBy?: DialogClosedBy;
	onConfirm: () => void;
	onCancel: () => void;
	children?: JSX.Element;
}) {
	const { t } = useI18n();
	return (
		<Dialog
			closedBy={props.closedBy}
			onClose={() => props.onCancel()}
			icon={
				<Show when={props.destructive}>
					<IconTile tone={IconTileTone.Brick}>
						<Trash2 />
					</IconTile>
				</Show>
			}
			open={props.open}
			title={props.title}
		>
			<div class="muted">{props.children}</div>
			<div class="mt-4 dialog-actions">
				<button
					autofocus
					class="btn"
					onClick={() => props.onCancel()}
					type="button"
				>
					{t("common.cancel")}
				</button>
				<button
					class={["btn", props.destructive ? "btn-error" : "btn-primary"]}
					disabled={props.busy}
					onClick={() => props.onConfirm()}
					type="button"
				>
					{props.confirmLabel}
				</button>
			</div>
		</Dialog>
	);
}
