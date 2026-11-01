import AppWindow from "@lucide/solid/icons/app-window";
import Layers from "@lucide/solid/icons/layers";
import LibraryBig from "@lucide/solid/icons/library-big";
import { useMutation } from "@tanstack/solid-query";
import { Link, useNavigate } from "@tanstack/solid-router";

import {
	createEffect,
	createMemo,
	createSignal,
	createUniqueId,
	For,
	Match,
	onSettled,
	Show,
	Switch,
	untrack,
} from "solid-js";
import { toast } from "solid-sonner";
import type {
	AppCoreBatchCreateNodesInput,
	NormalLibrary,
} from "../api-client";
import { useAppServices } from "../app";
import { Dialog } from "../components/ui/dialog";
import { EmptyState } from "../components/ui/empty-state";
import { Field } from "../components/ui/field";
import { Notice, NoticeTone } from "../components/ui/notice";
import { StarToggle } from "../components/ui/star-toggle";
import { TagInput } from "../components/ui/tag-input";
import { useI18n } from "../i18n";
import { FolderField } from "../routes/_app/-transfer-parts";
import { LoadFailure } from "../routes/_app/libraries/-library-pane";
import {
	useLibraries,
	useLibraryTree,
	useRefreshLibrary,
} from "../routes/_app/libraries/-library-queries";
import { displayTitle } from "../routes/_app/libraries/-tree-model";
import { type CaptureDraft, NOTES_LIMIT, parseWebAddress } from "./draft";
import { DuplicateNotice } from "./duplicate-notice";
import type {
	AppCoreTabCaptureClient,
	CaptureService,
	CaptureTarget,
	SaveTarget,
} from "./index";
import { SaveTabs } from "./save-tabs";

const TYPING_PAUSE_MS = 300;

interface CaptureFormProps {
	draft: CaptureDraft;
	onChange: (change: (current: CaptureDraft) => CaptureDraft) => void;
	tabCapture?: AppCoreTabCaptureClient | null;
	onSave: (target: SaveTarget) => ReturnType<CaptureService["saveBookmark"]>;
	onSaved?: () => void;
	onDismiss?: () => void;
}
export function CaptureForm(props: CaptureFormProps) {
	const { t } = useI18n();
	const { capture } = useAppServices();
	const { query: librariesQuery, libraries } = useLibraries();
	// Undefined until it has been read.
	const [remembered, setRemembered] = createSignal<
		CaptureTarget | null | undefined
	>(undefined);

	onSettled(() => {
		let mounted = true;
		void capture.loadTarget().then((target) => {
			if (mounted) {
				setRemembered(target);
			}
		});
		return () => {
			mounted = false;
		};
	});

	return (
		<Switch
			fallback={
				<p class="muted" role="status">
					{t("capture.loadingLibraries")}
				</p>
			}
		>
			<Match when={librariesQuery.error}>
				{(error) => (
					<LoadFailure
						message={error().message}
						onRetry={() => void librariesQuery.refetch()}
						title={t("common.librariesCouldNotBeLoaded")}
					/>
				)}
			</Match>
			<Match when={librariesQuery.isSuccess && libraries().length === 0}>
				<EmptyState
					actions={
						<Link
							class="btn btn-primary"
							onClick={() => props.onDismiss?.()}
							to="/libraries"
						>
							{t("capture.openLibraries")}
						</Link>
					}
					icon={<LibraryBig />}
					title={t("capture.createALibraryFirst")}
				>
					{t("capture.whatSaveNeedsLibraryGo")}
				</EmptyState>
			</Match>
			<Match when={libraries().length > 0 && remembered() !== undefined}>
				<BookmarkEditor
					{...props}
					libraries={libraries()}
					remembered={remembered() ?? null}
				/>
			</Match>
		</Switch>
	);
}

/** Mounted only with a library to save to. */
function BookmarkEditor(
	props: CaptureFormProps & {
		libraries: readonly NormalLibrary[];
		/** Where something was last saved from this client. */
		remembered: CaptureTarget | null;
	},
) {
	const { t } = useI18n();
	const navigate = useNavigate();
	const { apiClient: client, capture } = useAppServices();
	const tabCapture = untrack(() => props.tabCapture);
	const prefix = createUniqueId();
	const refresh = useRefreshLibrary();
	const draft = () => props.draft;
	const update = (patch: Partial<CaptureDraft>) =>
		props.onChange((current) => ({ ...current, ...patch }));
	const [lookupUrl, setLookupUrl] = createSignal<string | null>(() =>
		parseWebAddress(untrack(draft).url),
	);
	const [urlError, setUrlError] = createSignal<string | null>(null);
	const [notesError, setNotesError] = createSignal<string | null>(null);
	const [saveError, setSaveError] = createSignal<string | null>(null);
	const [savingTabs, setSavingTabs] = createSignal(false);
	// The address can change through typing, a new share or an incoming capture.
	createEffect(
		() => parseWebAddress(draft().url),
		(url) => {
			if (url === untrack(lookupUrl)) return;
			const timer = setTimeout(
				() => setLookupUrl(url),
				url ? TYPING_PAUSE_MS : 0,
			);
			return () => clearTimeout(timer);
		},
	);

	const fillFromTab = async () => {
		const page = await tabCapture?.getActiveTab().catch(() => null);
		if (!page) {
			toast.info(t("capture.currentTabNotWebPage"));
			return;
		}
		setUrlError(null);
		update(page);
	};

	const target = () => draft().target ?? props.remembered;
	const libraryId = createMemo(() => {
		const wanted = target()?.libraryId;
		return (
			props.libraries.find((library) => library.id === wanted) ??
			props.libraries[0]
		)?.id;
	});

	onSettled(() => {
		let mounted = true;
		const prefill = async () => {
			if (!tabCapture || untrack(draft).url) {
				return;
			}
			const page = await tabCapture.getActiveTab().catch(() => null);
			// What someone has started typing is theirs.
			if (mounted && page && untrack(() => !draft().url && !draft().title)) {
				update(page);
			}
		};
		void prefill();
		return () => {
			mounted = false;
		};
	});

	const { query: treeQuery, tree } = useLibraryTree(() => ({
		libraryId: libraryId() ?? "",
	}));
	const folder = createMemo(() => {
		const wanted = tree()?.get(target()?.folderId);
		return wanted?.nodeType === "folder" && !wanted.isDeleted
			? wanted
			: (tree()?.root ?? null);
	});

	const saveMutation = useMutation(() => ({
		mutationFn: async (options: CaptureTarget) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return props.onSave({ client: activeClient, ...options });
		},
		onSuccess: (result, options) => {
			if (!result.valid) return;
			const { node } = result;
			toast.success(t("common.savedName", { name: displayTitle(node, t) }), {
				action: {
					label: t("capture.show"),
					onClick: () =>
						void navigate({
							params: {
								libraryId: options.libraryId,
								folderId: options.folderId,
							},
							search: { nodeId: node.id },
							to: "/libraries/$libraryId/{-$folderId}",
						}),
				},
			});
			void refresh(options.libraryId);
		},
	}));
	const saveTabsMutation = useMutation(() => ({
		mutationFn: async (options: {
			libraryId: string;
			input: AppCoreBatchCreateNodesInput;
		}) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return capture.saveTabs({ client: activeClient, ...options });
		},
		onSuccess: ({ created, skippedDuplicates, folder }, options) => {
			toast.success(t("capture.savedCountTab", { count: created.length }), {
				description:
					[
						folder
							? t("capture.inTheFolderName", { name: displayTitle(folder, t) })
							: "",
						skippedDuplicates === 0
							? ""
							: t("capture.countDuplicateSkipped", {
									count: skippedDuplicates,
								}),
					]
						.filter(Boolean)
						.join(" ") || undefined,
			});
			void refresh(options.libraryId);
		},
	}));

	const save = () => {
		const id = libraryId();
		const parent = folder();
		if (!id || !parent) return;
		setSaveError(null);
		setUrlError(null);
		setNotesError(null);
		saveMutation.mutate({ libraryId: id, folderId: parent.id }).then(
			(result) => {
				if (result.valid) {
					props.onSaved?.();
					return;
				}
				if (result.invalidUrl)
					setUrlError(t("common.enterWebAddressSuchExample"));
				if (result.notesTooLong)
					setNotesError(
						t("capture.notesCanHoldUpLimit", {
							limit: NOTES_LIMIT.toLocaleString("en"),
						}),
					);
			},
			(error) =>
				setSaveError(error instanceof Error ? error.message : String(error)),
		);
	};

	const targetFields = (idPrefix: string) => (
		<div class="grid grid-cols-2 gap-3">
			<Field for={`${idPrefix}-library`} label={t("common.library")}>
				<select
					class="select w-full"
					id={`${idPrefix}-library`}
					onChange={(event) =>
						update({
							target: { libraryId: event.currentTarget.value, folderId: null },
						})
					}
					value={libraryId() ?? ""}
				>
					<For each={props.libraries} keyed={(library) => library.id}>
						{(library) => (
							<option value={library().id}>{library().name}</option>
						)}
					</For>
				</select>
			</Field>
			<Show
				fallback={
					<Field for={`${idPrefix}-folder`} label={t("common.folder")}>
						<select class="select w-full" disabled id={`${idPrefix}-folder`}>
							<option>
								{treeQuery.isError
									? t("capture.notAvailable")
									: t("common.loading")}
							</option>
						</select>
					</Field>
				}
				when={tree()}
			>
				{(currentTree) => (
					<FolderField
						id={`${idPrefix}-folder`}
						label={t("common.folder")}
						onChange={(folderId) => {
							const id = libraryId();
							if (id) {
								update({ target: { libraryId: id, folderId } });
							}
						}}
						tree={currentTree()}
						value={folder()?.id ?? ""}
					/>
				)}
			</Show>
		</div>
	);

	return (
		<>
			<Show when={tabCapture}>
				<div class="cluster justify-end">
					<button
						aria-label={t("capture.useCurrentTab")}
						class="btn btn-ghost btn-sm"
						disabled={saveMutation.isPending}
						onClick={() => void fillFromTab()}
						title={t("capture.useCurrentTab")}
						type="button"
					>
						<AppWindow aria-hidden="true" class="size-4" />
						<span class="hidden @min-[40rem]/page:inline">
							{t("capture.useCurrentTab")}
						</span>
					</button>
					<button
						class="btn btn-ghost btn-sm"
						onClick={() => setSavingTabs(true)}
						type="button"
					>
						<Layers aria-hidden="true" class="size-4" />
						{t("capture.saveOpenTabs")}
					</button>
				</div>
			</Show>
			<form
				aria-label={t("common.capture")}
				onSubmit={(event) => {
					event.preventDefault();
					save();
				}}
			>
				{/* What it is, where it goes, then what to remember about it. */}
				{/* An edit made while it is being saved would seem to change the
				    bookmark, and saving again would add a second one. */}
				<fieldset
					class="capture-groups min-w-0"
					disabled={saveMutation.isPending}
				>
					<div class="form-stack">
						<Field
							error={urlError()}
							for={`${prefix}-url`}
							label={t("common.address")}
						>
							<input
								aria-describedby={
									urlError() ? `${prefix}-url-error` : undefined
								}
								aria-invalid={urlError() ? "true" : "false"}
								autocomplete="off"
								class="input w-full font-mono"
								id={`${prefix}-url`}
								inputmode="url"
								onInput={(event) => {
									const { value } = event.currentTarget;
									setUrlError(null);
									update({ url: value });
								}}
								placeholder="example.org/page"
								spellcheck="false"
								type="text"
								value={draft().url}
							/>
						</Field>
						<Show keyed when={lookupUrl()}>
							{(url) => (
								<DuplicateNotice url={url} onOpen={() => props.onDismiss?.()} />
							)}
						</Show>
						<div class="flex items-end gap-2">
							<div class="min-w-0 flex-1">
								<Field for={`${prefix}-title`} label={t("common.title")}>
									<input
										autocomplete="off"
										class="input w-full"
										id={`${prefix}-title`}
										onInput={(event) => {
											const { value } = event.currentTarget;
											update({ title: value });
										}}
										placeholder={t("capture.optional")}
										type="text"
										value={draft().title}
									/>
								</Field>
							</div>
							<StarToggle
								iconOnly
								label={t("common.starred")}
								onChange={(starred) => update({ starred })}
								pressed={draft().starred}
								size="md"
							/>
						</div>
					</div>
					<div class="capture-place form-stack">
						{targetFields(prefix)}
						<Show when={treeQuery.error}>
							{(error) => (
								<Notice
									actions={
										<button
											class="btn btn-sm"
											onClick={() => void treeQuery.refetch()}
											type="button"
										>
											{t("common.retry")}
										</button>
									}
									title={t("capture.foldersLibraryCouldNotLoaded")}
									tone={NoticeTone.Error}
								>
									{error().message}
								</Notice>
							)}
						</Show>
						<Field for={`${prefix}-tags`} label={t("common.tags")}>
							<TagInput
								id={`${prefix}-tags`}
								onChange={(change) =>
									props.onChange((current) => ({
										...current,
										tags: change(current.tags),
									}))
								}
								placeholder={t("capture.optional")}
								tags={draft().tags}
							/>
						</Field>
					</div>
					<Field
						error={notesError()}
						for={`${prefix}-notes`}
						label={t("common.notes")}
					>
						<textarea
							aria-describedby={
								notesError() ? `${prefix}-notes-error` : undefined
							}
							aria-invalid={notesError() ? "true" : "false"}
							class="textarea min-h-16 w-full"
							id={`${prefix}-notes`}
							onInput={(event) => {
								const { value } = event.currentTarget;
								setNotesError(null);
								update({ notes: value });
							}}
							placeholder={t("capture.optional")}
							rows={2}
							value={draft().notes}
						/>
					</Field>
				</fieldset>
				<Show when={saveError()}>
					{(message) => (
						<div class="mt-4">
							<Notice
								title={t("capture.theBookmarkWasNotSaved")}
								tone={NoticeTone.Error}
							>
								{message()}
							</Notice>
						</div>
					)}
				</Show>
				{/* Stays in reach where the form is taller than the window. */}
				<div class="sticky bottom-0 mt-5 flex flex-wrap items-center justify-end gap-2 -mx-(--panel-padding) -mb-(--panel-padding) rounded-b-box border-hairline border-t bg-surface px-(--panel-padding) py-3 @min-[40rem]/page:static @min-[40rem]/page:mx-0 @min-[40rem]/page:mb-0 @min-[40rem]/page:border-0 @min-[40rem]/page:p-0">
					<Show when={props.onDismiss}>
						<button
							type="button"
							class="btn"
							disabled={saveMutation.isPending}
							onClick={() => props.onDismiss?.()}
						>
							{t("common.cancel")}
						</button>
					</Show>
					<button
						class="btn btn-primary"
						disabled={saveMutation.isPending || folder() === null}
						type="submit"
					>
						{saveMutation.isPending
							? t("common.saving")
							: t("capture.saveBookmark")}
					</button>
				</div>
			</form>
			<Show when={tabCapture}>
				{(currentTabCapture) => (
					<Dialog
						onClose={() => setSavingTabs(false)}
						open={savingTabs()}
						title={t("capture.saveOpenTabs")}
					>
						<SaveTabs
							folderId={folder()?.id ?? null}
							onSave={async (input) => {
								const id = libraryId();
								if (!id) {
									throw new Error(t("capture.chooseALibraryFirst"));
								}
								await saveTabsMutation.mutate({ libraryId: id, input });
								setSavingTabs(false);
							}}
							tabCapture={currentTabCapture()}
							target={targetFields("tabs")}
						/>
					</Dialog>
				)}
			</Show>
		</>
	);
}
