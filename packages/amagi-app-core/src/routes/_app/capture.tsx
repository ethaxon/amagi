import AppWindow from "@lucide/solid/icons/app-window";
import Layers from "@lucide/solid/icons/layers";
import LibraryBig from "@lucide/solid/icons/library-big";
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/solid-router";
import { type } from "arktype";
import { isEqual } from "es-toolkit/predicate";
import {
	createMemo,
	createSignal,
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
	AppCoreCreateNodeInput,
	AppCoreLibraryView,
} from "../../api-client";
import {
	apiAuditEventsQueryKey,
	apiLibrariesQueryKey,
	apiLibraryTreeQueryKey,
	apiSearchQueryKey,
} from "../../api-client";
import { useAppServices } from "../../app";
import type { CaptureTarget } from "../../capture";
import { Dialog } from "../../components/ui/dialog";
import { EmptyState } from "../../components/ui/empty-state";
import { Field } from "../../components/ui/field";
import { Notice, NoticeTone } from "../../components/ui/notice";
import { Page } from "../../components/ui/page";
import { StarToggle } from "../../components/ui/star-toggle";
import { TagInput } from "../../components/ui/tag-input";
import { useI18n } from "../../i18n";
import {
	draftFromShare,
	emptyCaptureDraft,
	NOTES_LIMIT,
	parseWebAddress,
} from "./-capture/capture-model";
import { DuplicateNotice } from "./-capture/duplicate-notice";
import { SaveTabs } from "./-capture/save-tabs";
import { FolderField } from "./-transfer-parts";
import { LoadFailure } from "./libraries/-library-pane";
import { BookmarkTree, displayTitle, urlHost } from "./libraries/-tree-model";

const TYPING_PAUSE_MS = 300;

// The router reads shared text that looks like JSON as a value of that type.
const sharedText = type("unknown").pipe((value) =>
	value === undefined || typeof value === "string"
		? value
		: JSON.stringify(value),
);

const captureSearchSchema = type({
	"url?": sharedText,
	"title?": sharedText,
	"text?": sharedText,
});

export const Route = createFileRoute("/_app/capture")({
	validateSearch: captureSearchSchema,
	component: CaptureRoute,
});

function CaptureRoute() {
	const { t } = useI18n();
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
		captureTargets,
	} = useAppServices();
	const search = Route.useSearch();
	// Undefined until it has been read.
	const [remembered, setRemembered] = createSignal<
		CaptureTarget | null | undefined
	>(undefined);

	onSettled(() => {
		let mounted = true;
		void captureTargets.load().then((target) => {
			if (mounted) {
				setRemembered(target);
			}
		});
		return () => {
			mounted = false;
		};
	});

	const librariesQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: apiLibrariesQueryKey({
				apiBaseUrl: apiBaseUrl(),
				selectedAuthSource: selectedAuthSource(),
			}),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listLibraries();
			},
			enabled: activeClient !== null,
		};
	});
	const libraries = createMemo(() =>
		librariesQuery.isSuccess
			? (librariesQuery.data ?? []).filter(
					(library) => library.kind === "normal",
				)
			: [],
	);

	return (
		<Switch
			fallback={
				<Page title={t("common.capture")}>
					<p class="muted page-gutter" role="status">
						{t("capture.loadingLibraries")}
					</p>
				</Page>
			}
		>
			<Match when={librariesQuery.error}>
				{(error) => (
					<Page title={t("common.capture")}>
						<LoadFailure
							message={error().message}
							onRetry={() => void librariesQuery.refetch()}
							title={t("common.librariesCouldNotBeLoaded")}
						/>
					</Page>
				)}
			</Match>
			<Match when={librariesQuery.isSuccess && libraries().length === 0}>
				<Page title={t("common.capture")}>
					<EmptyState
						actions={
							<Link class="btn btn-primary" to="/libraries">
								{t("capture.openLibraries")}
							</Link>
						}
						icon={<LibraryBig />}
						title={t("capture.createALibraryFirst")}
					>
						{t("capture.whatSaveNeedsLibraryGo")}
					</EmptyState>
				</Page>
			</Match>
			<Match when={libraries().length > 0 && remembered() !== undefined}>
				<Capture
					libraries={libraries()}
					remembered={remembered() ?? null}
					shared={search()}
				/>
			</Match>
		</Switch>
	);
}

/** Mounted only with a library to save to. */
function Capture(props: {
	libraries: readonly AppCoreLibraryView[];
	/** Where something was last saved from this client. */
	remembered: CaptureTarget | null;
	shared: typeof captureSearchSchema.infer;
}) {
	const { t } = useI18n();
	const navigate = useNavigate({ from: "/capture" });
	const queryClient = useQueryClient();
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
		tabCapture,
		captureTargets,
	} = useAppServices();

	const shared = createMemo(() => draftFromShare(props.shared), {
		equals: isEqual,
	});
	// Sharing again into an open window starts over with what was shared.
	const [draft, setDraft] = createSignal(() => shared());
	const [lookupUrl, setLookupUrl] = createSignal<string | null>(() =>
		parseWebAddress(shared().url),
	);
	const [urlError, setUrlError] = createSignal<string | null>(null);
	const [notesError, setNotesError] = createSignal<string | null>(null);
	const [saveError, setSaveError] = createSignal<string | null>(null);
	const [savingTabs, setSavingTabs] = createSignal(false);
	let lookupTimer: ReturnType<typeof setTimeout> | undefined;

	const scheduleLookup = (url: string, delay = TYPING_PAUSE_MS) => {
		clearTimeout(lookupTimer);
		lookupTimer = setTimeout(
			() => setLookupUrl(parseWebAddress(url)),
			parseWebAddress(url) ? delay : 0,
		);
	};

	const fillFromTab = async () => {
		const page = await tabCapture?.getActiveTab().catch(() => null);
		if (!page) {
			toast.info(t("capture.currentTabNotWebPage"));
			return;
		}
		setUrlError(null);
		setDraft((current) => ({ ...current, ...page }));
		scheduleLookup(page.url, 0);
	};

	const [target, setTarget] = createSignal<{
		libraryId: string;
		folderId: string | null;
	} | null>(() => props.remembered);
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
			if (!tabCapture || untrack(shared).url) {
				return;
			}
			const page =
				(await tabCapture.consumePendingContextCapture().catch(() => null)) ??
				(await tabCapture.getActiveTab().catch(() => null));
			// What someone has started typing is theirs.
			if (mounted && page && untrack(() => !draft().url && !draft().title)) {
				setDraft((current) => ({ ...current, ...page }));
				scheduleLookup(page.url, 0);
			}
		};
		void prefill();
		return () => {
			mounted = false;
			clearTimeout(lookupTimer);
		};
	});

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
	const treeQuery = useQuery(() => {
		const activeClient = client();
		const id = libraryId();
		return {
			queryKey: apiLibraryTreeQueryKey(connectionOptions(), id ?? ""),
			queryFn: async () => {
				if (!activeClient || !id) {
					throw new Error("API client is unavailable");
				}
				return activeClient.getLibraryTree(id);
			},
			enabled: activeClient !== null && id !== undefined,
		};
	});
	// Plain copies: the query store's proxies must not leak into event handlers.
	const tree = createMemo(() =>
		treeQuery.isSuccess && treeQuery.data
			? new BookmarkTree(treeQuery.data.nodes.map((node) => ({ ...node })))
			: null,
	);
	const folder = createMemo(() => {
		const wanted = tree()?.get(target()?.folderId);
		return wanted?.nodeType === "folder" && !wanted.isDeleted
			? wanted
			: (tree()?.root ?? null);
	});

	const refresh = (savedTo: string) => {
		for (const queryKey of [
			apiLibraryTreeQueryKey(connectionOptions(), savedTo),
			apiSearchQueryKey(connectionOptions()),
			apiAuditEventsQueryKey(connectionOptions()),
		]) {
			void queryClient.invalidateQueries({ queryKey });
		}
	};
	const saveMutation = useMutation(() => ({
		mutationFn: async (options: {
			libraryId: string;
			input: AppCoreCreateNodeInput;
		}) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return activeClient.createNode(options);
		},
		onSuccess: (node, options) => {
			toast.success(t("common.savedName", { name: displayTitle(node, t) }), {
				action: {
					label: t("capture.show"),
					onClick: () =>
						void navigate({
							to: "/libraries",
							search: {
								libraryId: options.libraryId,
								folderId: options.input.parentId,
								nodeId: node.id,
							},
						}),
				},
			});
			refresh(options.libraryId);
			void captureTargets.remember({
				libraryId: options.libraryId,
				folderId: options.input.parentId,
			});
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
			return activeClient.batchCreateNodes(options);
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
			refresh(options.libraryId);
			void captureTargets.remember({
				libraryId: options.libraryId,
				folderId: options.input.parentId,
			});
		},
	}));

	const save = () => {
		const id = libraryId();
		const parent = folder();
		const { title, notes, tags, starred, url: entered } = draft();
		const url = parseWebAddress(entered);
		const description = notes.trim();
		const tooLong = [...description].length > NOTES_LIMIT;
		setSaveError(null);
		setUrlError(url ? null : t("common.enterWebAddressSuchExample"));
		setNotesError(
			tooLong
				? t("capture.notesCanHoldUpLimit", {
						limit: NOTES_LIMIT.toLocaleString("en"),
					})
				: null,
		);
		if (!url || tooLong || !id || !parent) {
			return;
		}
		const meta = {
			...(description ? { description } : {}),
			...(tags.length > 0 ? { tags: [...tags] } : {}),
			...(starred ? { starred } : {}),
		};
		saveMutation
			.mutate({
				libraryId: id,
				input: {
					parentId: parent.id,
					nodeType: "bookmark",
					title: title.trim() || urlHost(url),
					url,
					...(Object.keys(meta).length > 0 ? { meta } : {}),
				},
			})
			// Runs outside the mutation's transaction, which holds its writes until
			// every refetch it triggers has landed.
			.then(
				() => {
					clearTimeout(lookupTimer);
					setDraft(emptyCaptureDraft);
					setLookupUrl(null);
					// Reloading must not offer what is saved already.
					void navigate({ replace: true, search: {} });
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
						setTarget({ libraryId: event.currentTarget.value, folderId: null })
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
								setTarget({ libraryId: id, folderId });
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
		<Page
			actions={
				<Show when={tabCapture}>
					<div class="cluster">
						<button
							aria-label={t("capture.useCurrentTab")}
							class="btn btn-ghost btn-sm"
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
			}
			title={t("common.capture")}
		>
			<div class="max-w-5xl page-gutter page-sections">
				<form
					aria-label={t("common.capture")}
					class="surface panel-padding"
					onSubmit={(event) => {
						event.preventDefault();
						save();
					}}
				>
					{/* What it is, where it goes, then what to remember about it. */}
					<div class="capture-groups">
						<div class="form-stack">
							<Field
								error={urlError()}
								for="capture-url"
								label={t("common.address")}
							>
								<input
									aria-describedby={
										urlError() ? "capture-url-error" : undefined
									}
									aria-invalid={urlError() ? "true" : "false"}
									autocomplete="off"
									class="input w-full font-mono"
									id="capture-url"
									inputmode="url"
									onInput={(event) => {
										const { value } = event.currentTarget;
										setUrlError(null);
										setDraft((current) => ({ ...current, url: value }));
										scheduleLookup(value);
									}}
									placeholder="example.org/page"
									spellcheck="false"
									type="text"
									value={draft().url}
								/>
							</Field>
							<Show keyed when={lookupUrl()}>
								{(url) => <DuplicateNotice url={url} />}
							</Show>
							<div class="flex items-end gap-2">
								<div class="min-w-0 flex-1">
									<Field for="capture-title" label={t("common.title")}>
										<input
											autocomplete="off"
											class="input w-full"
											id="capture-title"
											onInput={(event) => {
												const { value } = event.currentTarget;
												setDraft((current) => ({ ...current, title: value }));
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
									onChange={(starred) =>
										setDraft((current) => ({ ...current, starred }))
									}
									pressed={draft().starred}
									size="md"
								/>
							</div>
						</div>
						<div class="capture-place form-stack">
							{targetFields("capture")}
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
							<Field for="capture-tags" label={t("common.tags")}>
								<TagInput
									id="capture-tags"
									onChange={(update) =>
										setDraft((current) => ({
											...current,
											tags: update(current.tags),
										}))
									}
									placeholder={t("capture.optional")}
									tags={draft().tags}
								/>
							</Field>
						</div>
						<Field
							error={notesError()}
							for="capture-notes"
							label={t("common.notes")}
						>
							<textarea
								aria-describedby={
									notesError() ? "capture-notes-error" : undefined
								}
								aria-invalid={notesError() ? "true" : "false"}
								class="textarea min-h-16 w-full"
								id="capture-notes"
								onInput={(event) => {
									const { value } = event.currentTarget;
									setNotesError(null);
									setDraft((current) => ({ ...current, notes: value }));
								}}
								placeholder={t("capture.optional")}
								rows={2}
								value={draft().notes}
							/>
						</Field>
					</div>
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
					<div class="sticky bottom-0 mt-5 -mx-(--panel-padding) -mb-(--panel-padding) rounded-b-box border-hairline border-t bg-surface px-(--panel-padding) py-3 @min-[40rem]/page:static @min-[40rem]/page:mx-0 @min-[40rem]/page:mb-0 @min-[40rem]/page:border-0 @min-[40rem]/page:p-0">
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
			</div>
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
		</Page>
	);
}
