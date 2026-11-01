import ArrowDownUp from "@lucide/solid/icons/arrow-down-up";
import BookPlus from "@lucide/solid/icons/book-plus";
import Files from "@lucide/solid/icons/files";
import Settings2 from "@lucide/solid/icons/settings-2";
import { useQueryClient } from "@tanstack/solid-query";
import {
	createFileRoute,
	Link,
	Outlet,
	useNavigate,
	useParams,
} from "@tanstack/solid-router";
import { For, Show } from "solid-js";
import { Page } from "../../../components/ui/page";
import { ReloadButton } from "../../../components/ui/reload-button";
import { useI18n } from "../../../i18n";
import { LoadFailure } from "./-library-pane";
import { LibraryDialog, useLibraries } from "./-library-queries";

export const Route = createFileRoute("/_app/libraries")({
	component: LibrariesRoute,
});

/** What every page about libraries shares: which library, and what to do with it. */
function LibrariesRoute() {
	const { t } = useI18n();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { query, queryKey, libraries } = useLibraries();
	const params = useParams({ strict: false });

	const showDialog = (dialog: LibraryDialog) =>
		void navigate({
			replace: true,
			to: ".",
			search: (current) => ({ ...current, dialog }),
		});

	return (
		<Page
			actions={
				<>
					<Show when={params().libraryId}>
						{(libraryId) => (
							<div class="cluster">
								<button
									aria-label={t("libraries.duplicates")}
									class="btn btn-ghost btn-sm"
									onClick={() => showDialog(LibraryDialog.Duplicates)}
									title={t("libraries.findBookmarksSavedMoreThan")}
									type="button"
								>
									<Files aria-hidden="true" class="size-4" />
									<span class="hidden @min-[52rem]/page:inline">
										{t("libraries.duplicates")}
									</span>
								</button>
								<Link
									aria-label={t("libraries.importExport")}
									class="btn btn-ghost btn-sm aria-[current=page]:btn-tint"
									params={{ libraryId: libraryId() }}
									search={{ folderId: params().folderId }}
									title={t("libraries.importOrExportBookmarks")}
									to="/libraries/$libraryId/transfer"
								>
									<ArrowDownUp aria-hidden="true" class="size-4" />
									<span class="hidden @min-[40rem]/page:inline">
										{t("libraries.importExport")}
									</span>
								</Link>
							</div>
						)}
					</Show>
					<ReloadButton
						busy={query.isFetching}
						onReload={() =>
							// Tree and search keys extend this one.
							void queryClient.invalidateQueries({ queryKey: queryKey() })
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
									// Absent would keep the open folder.
									params: {
										libraryId: event.currentTarget.value,
										folderId: undefined,
									},
									to: "/libraries/$libraryId/{-$folderId}",
								})
							}
							value={params().libraryId ?? ""}
						>
							<Show when={!params().libraryId}>
								<option disabled value="">
									{t("libraries.newLibrary")}
								</option>
							</Show>
							<For each={libraries()} keyed={(library) => library.id}>
								{(library) => (
									<option value={library().id}>{library().name}</option>
								)}
							</For>
						</select>
					</Show>
					<Show when={params().libraryId}>
						<button
							aria-label={t("libraries.librarySettings")}
							class="btn btn-ghost btn-square btn-sm"
							onClick={() => showDialog(LibraryDialog.Settings)}
							title={t("libraries.renameOrDeleteThisLibrary")}
							type="button"
						>
							<Settings2 aria-hidden="true" class="size-4" />
						</button>
					</Show>
					<Link
						aria-label={t("libraries.newLibrary")}
						class="btn btn-ghost btn-square btn-sm aria-[current=page]:btn-tint"
						title={t("libraries.newLibrary")}
						to="/libraries/new"
					>
						<BookPlus aria-hidden="true" class="size-4" />
					</Link>
				</div>
			}
			hideTitleWhenNarrow={libraries().length > 0}
			layout="fill"
			title={t("common.libraries")}
		>
			<Show
				fallback={
					<LoadFailure
						message={query.error?.message ?? ""}
						onRetry={() => void query.refetch()}
						title={t("common.librariesCouldNotBeLoaded")}
					/>
				}
				when={!query.error}
			>
				<Outlet />
			</Show>
		</Page>
	);
}
