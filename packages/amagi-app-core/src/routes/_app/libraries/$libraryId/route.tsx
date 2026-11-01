import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { createFileRoute, Outlet, useNavigate } from "@tanstack/solid-router";
import { type } from "arktype";
import { createMemo, Show } from "solid-js";
import { toast } from "solid-sonner";
import type { NormalLibrary } from "../../../../api-client";
import {
	apiAuditEventsQueryKey,
	apiConflictsQueryKey,
	apiLibraryTreeQueryKey,
	apiSearchQueryKey,
	apiSpokesQueryKey,
	apiSyncPreviewsQueryKey,
} from "../../../../api-client";
import { useAppServices } from "../../../../app";
import { Dialog } from "../../../../components/ui/dialog";
import { useI18n } from "../../../../i18n";
import { Duplicates } from "../-duplicates";
import {
	LibraryDialog,
	upsertLibrary,
	useLibraries,
	useRefreshLibrary,
} from "../-library-queries";
import { LibrarySettings } from "../-library-settings";

const librarySearchSchema = type({
	"dialog?": type.enumerated(...Object.values(LibraryDialog)).or("undefined"),
});

export const Route = createFileRoute("/_app/libraries/$libraryId")({
	staticData: { resume: true },
	validateSearch: librarySearchSchema.onUndeclaredKey("delete"),
	component: LibraryRoute,
});

/** One library: the dialogs about it as a whole, over the page being shown. */
function LibraryRoute() {
	const { t } = useI18n();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();
	const params = Route.useParams();
	const search = Route.useSearch();
	const { query, queryKey, libraries } = useLibraries();
	const refreshLibrary = useRefreshLibrary();

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
	const library = createMemo(
		() =>
			libraries().find((candidate) => candidate.id === params().libraryId) ??
			null,
	);
	// Allow the tree request to start while the list verifies the address.
	const gone = createMemo(
		() => query.isSuccess && !query.isFetching && library() === null,
	);
	const closeDialog = () =>
		void navigate({
			replace: true,
			to: ".",
			search: (current) => ({ ...current, dialog: undefined }),
		});

	const renameLibraryMutation = useMutation(() => ({
		mutationFn: async (input: { libraryId: string; name: string }) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return activeClient.updateLibrary(input.libraryId, { name: input.name });
		},
		onSuccess: (renamed) => {
			queryClient.setQueryData<NormalLibrary[]>(queryKey(), (current = []) =>
				upsertLibrary(current, renamed),
			);
			toast.success(
				t("libraries.renamedTheLibraryToName", { name: renamed.name }),
			);
			void queryClient.invalidateQueries({
				queryKey: queryKey(),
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
		const name = libraries().find((entry) => entry.id === libraryId)?.name;
		const listKey = queryKey();
		const connection = connectionOptions();
		await deleteLibraryMutation.mutate(libraryId);
		// A list on its way would bring the deleted library back.
		await queryClient.cancelQueries({ queryKey: listKey, exact: true });
		// Leaves the library before anything re-reads what is gone.
		queryClient.setQueryData<NormalLibrary[]>(listKey, (current) =>
			current?.filter((entry) => entry.id !== libraryId),
		);
		toast.success(
			name
				? t("libraries.deletedLibraryName", { name })
				: t("libraries.libraryDeleted"),
		);
		await navigate({ replace: true, to: "/libraries" });
		queryClient.removeQueries({
			queryKey: apiLibraryTreeQueryKey(connection, libraryId),
		});
		for (const queryKey of [
			apiSearchQueryKey(connection),
			apiAuditEventsQueryKey(connection),
			apiSpokesQueryKey(connection),
			apiConflictsQueryKey(connection),
			apiSyncPreviewsQueryKey(connection),
		]) {
			void queryClient.invalidateQueries({ queryKey });
		}
	};

	return (
		<>
			<Show
				fallback={
					<p class="page-gutter" role="alert">
						{t("shell.pageNotFound")}
					</p>
				}
				when={!gone()}
			>
				<Outlet />
			</Show>
			<Dialog
				onClose={closeDialog}
				open={!!library() && search().dialog === LibraryDialog.Duplicates}
				title={t("libraries.duplicates")}
				wide
			>
				<Duplicates
					libraryId={params().libraryId}
					onMerged={() => refreshLibrary(params().libraryId)}
				/>
			</Dialog>
			<Show when={library()}>
				{(library) => (
					<LibrarySettings
						lastNormal={libraries().length <= 1}
						library={library()}
						onClose={closeDialog}
						onDelete={deleteLibrary}
						onRename={async (libraryId, name) => {
							await renameLibraryMutation.mutate({ libraryId, name });
							closeDialog();
						}}
						open={search().dialog === LibraryDialog.Settings}
					/>
				)}
			</Show>
		</>
	);
}
