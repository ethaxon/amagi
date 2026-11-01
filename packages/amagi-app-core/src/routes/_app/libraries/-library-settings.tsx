import { createMemo, createSignal, flush, Show } from "solid-js";
import type { Library } from "../../../api-client";
import { AppCoreLastOneErrorCode, apiErrorCode } from "../../../api-client";
import {
	ConfirmDialog,
	Dialog,
	DialogClosedBy,
} from "../../../components/ui/dialog";
import { Field } from "../../../components/ui/field";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { useI18n } from "../../../i18n";
import { draftSchema, useDraft } from "../../../view-session";

const NAME_LIMIT = 120;

const LAST_LIBRARY = "libraries.onlyLibraryCreateAnotherOne";

/** Renames or deletes the library on screen; also serves unlocked vaults. */
export function LibrarySettings(props: {
	library: Pick<Library, "id" | "name" | "kind">;
	/** The server keeps at least one normal library per account. */
	lastNormal: boolean;
	open: boolean;
	onClose: () => void;
	/** Both reject with what to show. */
	onRename: (libraryId: string, name: string) => Promise<void>;
	onDelete: (libraryId: string) => Promise<void>;
}) {
	const { t } = useI18n();
	const [deleting, setDeleting] = createSignal<{
		id: string;
		name: string;
	} | null>(null);
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);
	const rename = useDraft(() => ({
		key: ["rename", props.library.id],
		schema: draftSchema({ name: "string" }),
		base: { name: props.library.name },
	}));
	const close = () => {
		rename.reset();
		props.onClose();
	};
	const isVault = createMemo(() => props.library.kind === "vault");
	const closedBy = () =>
		isVault() ? DialogClosedBy.CloseRequest : DialogClosedBy.Any;

	const remove = async (libraryId: string) => {
		setBusy(true);
		setError(null);
		// The mutation would hold these back until the server has answered.
		flush();
		try {
			await props.onDelete(libraryId);
			setDeleting(null);
		} catch (cause) {
			setError(
				apiErrorCode(cause) === AppCoreLastOneErrorCode.NormalLibrary
					? t(LAST_LIBRARY)
					: cause instanceof Error
						? cause.message
						: String(cause),
			);
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<Dialog
				closedBy={closedBy()}
				onClose={close}
				open={props.open}
				title={
					isVault() ? t("common.vaultSettings") : t("libraries.librarySettings")
				}
			>
				<RenameForm
					draft={rename.values().name}
					onChange={(name) => rename.change({ name })}
					label={isVault() ? t("common.vaultName") : t("libraries.libraryName")}
					name={props.library.name}
					onRename={(name) => props.onRename(props.library.id, name)}
				/>
				<div class="mt-4 divided-section">
					<p class="muted text-[0.8125rem]" id="library-delete-hint">
						{props.lastNormal
							? t(LAST_LIBRARY)
							: isVault()
								? t("libraries.deletingVaultCannotUndone")
								: t("libraries.deletingLibraryCannotUndone")}
					</p>
					<button
						aria-describedby="library-delete-hint"
						class="btn btn-danger btn-sm mt-2"
						disabled={props.lastNormal}
						onClick={() => {
							setError(null);
							setDeleting({ id: props.library.id, name: props.library.name });
							close();
						}}
						type="button"
					>
						{isVault()
							? t("libraries.deleteVault")
							: t("libraries.deleteLibrary")}
					</button>
				</div>
			</Dialog>
			<ConfirmDialog
				busy={busy()}
				closedBy={closedBy()}
				confirmLabel={
					isVault() ? t("libraries.deleteVault") : t("libraries.deleteLibrary")
				}
				destructive
				onCancel={() => setDeleting(null)}
				onConfirm={() => {
					const target = deleting();
					if (target) {
						void remove(target.id);
					}
				}}
				open={deleting() !== null}
				title={t("common.deleteName", { name: deleting()?.name ?? "" })}
			>
				<Show
					fallback={t("libraries.everyFolderBookmarkDeletedItems")}
					when={isVault()}
				>
					{t("libraries.everyFolderBookmarkIncludingDeleted")}
				</Show>{" "}
				{t("libraries.thisCannotBeUndone")}
				<Show when={error()}>
					{(message) => (
						<div class="mt-4">
							<Notice
								title={
									isVault()
										? t("libraries.theVaultWasNotDeleted")
										: t("libraries.theLibraryWasNotDeleted")
								}
								tone={NoticeTone.Error}
							>
								{message()}
							</Notice>
						</div>
					)}
				</Show>
			</ConfirmDialog>
		</>
	);
}

function RenameForm(props: {
	draft: string;
	onChange: (name: string) => void;
	label: string;
	name: string;
	onRename: (name: string) => Promise<void>;
}) {
	const { t } = useI18n();

	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);
	const next = createMemo(() => props.draft.trim());

	return (
		<form
			class="form-stack"
			onSubmit={async (event) => {
				event.preventDefault();
				const name = next();
				if (!name || name === props.name) {
					return;
				}
				setBusy(true);
				setError(null);
				// The mutation would hold these back until the server has answered.
				flush();
				try {
					await props.onRename(name);
				} catch (cause) {
					setError(cause instanceof Error ? cause.message : String(cause));
				} finally {
					setBusy(false);
				}
			}}
		>
			<Field error={error()} for="library-rename" label={props.label}>
				<input
					aria-describedby={error() ? "library-rename-error" : undefined}
					autocomplete="off"
					autofocus
					class="input w-full"
					id="library-rename"
					maxlength={NAME_LIMIT}
					onInput={(event) => props.onChange(event.currentTarget.value)}
					type="text"
					value={props.draft}
				/>
			</Field>
			<button
				class="btn btn-primary btn-sm"
				disabled={busy() || next() === "" || next() === props.name}
				type="submit"
			>
				{busy() ? t("libraries.renaming") : t("libraries.rename")}
			</button>
		</form>
	);
}
