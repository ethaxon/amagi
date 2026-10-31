import ArrowDownUp from "@lucide/solid/icons/arrow-down-up";
import BookPlus from "@lucide/solid/icons/book-plus";
import Files from "@lucide/solid/icons/files";
import LibraryBig from "@lucide/solid/icons/library-big";
import Settings2 from "@lucide/solid/icons/settings-2";
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import { createFileRoute, useNavigate } from "@tanstack/solid-router";
import { type } from "arktype";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { toast } from "solid-sonner";
import type { AppCoreLibraryView } from "../../../api-client";
import {
	apiAuditEventsQueryKey,
	apiConflictsQueryKey,
	apiLibrariesQueryKey,
	apiLibraryTreeQueryKey,
	apiSearchQueryKey,
	apiSpokesQueryKey,
	apiSyncPreviewsQueryKey,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { Dialog } from "../../../components/ui/dialog";
import { EmptyState } from "../../../components/ui/empty-state";
import { Page } from "../../../components/ui/page";
import { ReloadButton } from "../../../components/ui/reload-button";
import { useI18n } from "../../../i18n";
import { CreateLibraryForm } from "./-create-library-form";
import { Duplicates } from "./-duplicates";
import { FileTransfer } from "./-file-transfer";
import {
	LibraryPane,
	type LibraryPaneState,
	LoadFailure,
	TreeSkeleton,
} from "./-library-pane";
import { LibrarySettings } from "./-library-settings";

const librariesSearchSchema = type({
	"libraryId?": "string | undefined",
	"folderId?": "string | undefined",
	"nodeId?": "string | undefined",
	"deleted?": "boolean | undefined",
	"starred?": "boolean | undefined",
});

export const Route = createFileRoute("/_app/libraries/")({
	validateSearch: librariesSearchSchema,
	component: LibrariesRoute,
});

function LibrariesRoute() {
	const { t } = useI18n();
	const navigate = useNavigate({ from: "/libraries/" });
	const queryClient = useQueryClient();
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();

	const search = Route.useSearch();
	const [transferring, setTransferring] = createSignal(false);
	const [creatingLibrary, setCreatingLibrary] = createSignal(false);
	const [reviewingDuplicates, setReviewingDuplicates] = createSignal(false);
	const [managing, setManaging] = createSignal(false);

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
	const librariesKey = createMemo(() =>
		apiLibrariesQueryKey(connectionOptions()),
	);
	const librariesQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: librariesKey(),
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
		librariesQuery.isSuccess ? (librariesQuery.data ?? []) : [],
	);
	const selectedLibraryId = createMemo(() => {
		const list = libraries();
		const requested = search().libraryId;
		return requested && list.some((library) => library.id === requested)
			? requested
			: (list[0]?.id ?? null);
	});

	const selectedLibrary = createMemo(
		() =>
			libraries().find((library) => library.id === selectedLibraryId()) ?? null,
	);

	const createLibraryMutation = useMutation(() => ({
		mutationFn: async (name: string) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return activeClient.createLibrary({ kind: "normal", name });
		},
		onSuccess: (created) => {
			queryClient.setQueryData<AppCoreLibraryView[]>(
				librariesKey(),
				(current = []) => upsertLibrary(current, created.library),
			);
			queryClient.setQueryData(
				apiLibraryTreeQueryKey(connectionOptions(), created.library.id),
				created,
			);
			toast.success(
				t("libraries.createdLibraryName", { name: created.library.name }),
			);
		},
		onError: (error) => {
			toast.error(t("libraries.theLibraryWasNotCreated"), {
				description: error instanceof Error ? error.message : String(error),
			});
		},
	}));

	// Runs outside the mutation's transaction, which holds its writes until
	// every refetch it triggers has landed.
	const createLibrary = (name: string) => {
		createLibraryMutation.mutate(name).then(
			(created) => {
				setCreatingLibrary(false);
				void navigate({ search: { libraryId: created.library.id } });
			},
			() => undefined,
		);
	};

	const renameLibraryMutation = useMutation(() => ({
		mutationFn: async (input: { libraryId: string; name: string }) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return activeClient.updateLibrary(input.libraryId, { name: input.name });
		},
		onSuccess: (renamed) => {
			queryClient.setQueryData<AppCoreLibraryView[]>(
				librariesKey(),
				(current = []) => upsertLibrary(current, renamed),
			);
			toast.success(
				t("libraries.renamedTheLibraryToName", { name: renamed.name }),
			);
			void queryClient.invalidateQueries({
				queryKey: librariesKey(),
				exact: true,
			});
			for (const queryKey of [
				// Only the renamed library's tree and queries that surface its name.
				apiLibraryTreeQueryKey(connectionOptions(), renamed.id),
				apiSearchQueryKey(connectionOptions()),
				apiAuditEventsQueryKey(connectionOptions()),
				apiSpokesQueryKey(connectionOptions()),
				apiConflictsQueryKey(connectionOptions()),
				apiSyncPreviewsQueryKey(connectionOptions()),
			]) {
				void queryClient.invalidateQueries({ queryKey });
			}
		},
	}));
	const deleteLibraryMutation = useMutation(() => ({
		mutationFn: async (libraryId: string) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return activeClient.deleteLibrary(libraryId);
		},
	}));
	const deleteLibrary = async (libraryId: string) => {
		const name = libraries().find((library) => library.id === libraryId)?.name;
		await deleteLibraryMutation.mutate(libraryId);
		// A list on its way would bring the deleted library back.
		await queryClient.cancelQueries({ queryKey: librariesKey(), exact: true });
		// Leaves the library before anything re-reads what is gone.
		queryClient.setQueryData<AppCoreLibraryView[]>(librariesKey(), (current) =>
			current?.filter((library) => library.id !== libraryId),
		);
		toast.success(
			name
				? t("libraries.deletedLibraryName", { name })
				: t("libraries.libraryDeleted"),
		);
		await navigate({ replace: true, search: {} });
		queryClient.removeQueries({
			queryKey: apiLibraryTreeQueryKey(connectionOptions(), libraryId),
		});
		for (const queryKey of [
			apiSearchQueryKey(connectionOptions()),
			apiAuditEventsQueryKey(connectionOptions()),
			apiSpokesQueryKey(connectionOptions()),
			apiConflictsQueryKey(connectionOptions()),
			apiSyncPreviewsQueryKey(connectionOptions()),
		]) {
			void queryClient.invalidateQueries({ queryKey });
		}
	};

	return (
		<Page
			actions={
				<>
					<Show when={selectedLibraryId()}>
						<div class="cluster">
							<button
								aria-label={t("libraries.duplicates")}
								class="btn btn-ghost btn-sm"
								onClick={() => setReviewingDuplicates(true)}
								title={t("libraries.findBookmarksSavedMoreThan")}
								type="button"
							>
								<Files aria-hidden="true" class="size-4" />
								<span class="hidden @min-[52rem]/page:inline">
									{t("libraries.duplicates")}
								</span>
							</button>
							<button
								aria-label={t("libraries.importExport")}
								class="btn btn-ghost btn-sm"
								onClick={() => setTransferring(true)}
								title={t("libraries.importOrExportBookmarks")}
								type="button"
							>
								<ArrowDownUp aria-hidden="true" class="size-4" />
								<span class="hidden @min-[40rem]/page:inline">
									{t("libraries.importExport")}
								</span>
							</button>
						</div>
					</Show>
					<ReloadButton
						busy={librariesQuery.isFetching}
						onReload={() =>
							// Tree and search keys extend this one.
							void queryClient.invalidateQueries({ queryKey: librariesKey() })
						}
					/>
				</>
			}
			context={
				<div class="cluster flex-1">
					<Show when={libraries().length > 0}>
						<label class="sr-only" for="library-switcher">
							{t("common.library")}
						</label>
						<select
							class="select select-sm w-full max-w-72"
							id="library-switcher"
							onChange={(event) =>
								void navigate({
									search: { libraryId: event.currentTarget.value },
								})
							}
							value={selectedLibraryId() ?? ""}
						>
							<For each={libraries()} keyed={(library) => library.id}>
								{(library) => (
									<option value={library().id}>{library().name}</option>
								)}
							</For>
						</select>
					</Show>
					<Show when={selectedLibraryId()}>
						<button
							aria-label={t("libraries.librarySettings")}
							class="btn btn-ghost btn-square btn-sm"
							onClick={() => setManaging(true)}
							title={t("libraries.renameOrDeleteThisLibrary")}
							type="button"
						>
							<Settings2 aria-hidden="true" class="size-4" />
						</button>
					</Show>
					<button
						aria-label={t("libraries.newLibrary")}
						class="btn btn-ghost btn-square btn-sm"
						onClick={() => setCreatingLibrary(true)}
						title={t("libraries.newLibrary")}
						type="button"
					>
						<BookPlus aria-hidden="true" class="size-4" />
					</button>
				</div>
			}
			hideTitleWhenNarrow={libraries().length > 0}
			layout="fill"
			title={t("common.libraries")}
		>
			<Switch fallback={<TreeSkeleton />}>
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
						icon={<LibraryBig />}
						title={t("libraries.createYourFirstLibrary")}
					>
						<p class="mb-4">{t("libraries.bookmarksLiveLibraryOnServer")}</p>
						<CreateLibraryForm
							busy={createLibraryMutation.isPending}
							onCreate={createLibrary}
						/>
					</EmptyState>
				</Match>
				<Match when={selectedLibraryId()}>
					{(libraryId) => (
						<LibraryPane
							libraryId={libraryId()}
							onPlaceChange={(update, options) =>
								void navigate({
									...options,
									search: (current) => ({ ...current, ...update(current) }),
								})
							}
							place={search()}
						>
							{(pane) => (
								<>
									<LibraryTransfer
										libraryId={libraryId()}
										onClose={() => setTransferring(false)}
										open={transferring()}
										pane={pane}
									/>
									<Dialog
										onClose={() => setReviewingDuplicates(false)}
										open={reviewingDuplicates()}
										title={t("libraries.duplicates")}
										wide
									>
										<Duplicates
											libraryId={libraryId()}
											onMerged={pane.refresh}
										/>
									</Dialog>
								</>
							)}
						</LibraryPane>
					)}
				</Match>
			</Switch>
			<Show when={selectedLibrary()}>
				{(library) => (
					<LibrarySettings
						lastNormal={libraries().length <= 1}
						library={library()}
						onClose={() => setManaging(false)}
						onDelete={deleteLibrary}
						onRename={async (libraryId, name) => {
							await renameLibraryMutation.mutate({ libraryId, name });
							setManaging(false);
						}}
						open={managing()}
					/>
				)}
			</Show>
			<Dialog
				onClose={() => setCreatingLibrary(false)}
				open={creatingLibrary()}
				title={t("libraries.newLibrary")}
			>
				<CreateLibraryForm
					busy={createLibraryMutation.isPending}
					onCreate={createLibrary}
				/>
			</Dialog>
		</Page>
	);
}

function LibraryTransfer(props: {
	libraryId: string;
	open: boolean;
	onClose: () => void;
	pane: LibraryPaneState;
}) {
	const { t } = useI18n();

	return (
		<Dialog
			onClose={() => props.onClose()}
			open={props.open}
			title={t("libraries.importOrExport")}
		>
			<Show
				fallback={<p class="muted">{t("libraries.libraryNotLoadedYet")}</p>}
				when={props.pane.tree()}
			>
				{(currentTree) => (
					<FileTransfer
						libraryId={props.libraryId}
						onPlanApplied={async () => {
							await props.pane.refresh();
						}}
						folderId={props.pane.folderId() ?? ""}
						tree={currentTree()}
					/>
				)}
			</Show>
		</Dialog>
	);
}

function upsertLibrary(
	current: AppCoreLibraryView[],
	nextLibrary: AppCoreLibraryView,
) {
	const byId = new Map(current.map((library) => [library.id, library]));
	byId.set(nextLibrary.id, nextLibrary);
	return Array.from(byId.values()).sort((left, right) =>
		right.updatedAt.localeCompare(left.updatedAt),
	);
}
