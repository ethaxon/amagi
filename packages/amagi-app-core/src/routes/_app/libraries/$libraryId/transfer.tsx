import ChevronLeft from "@lucide/solid/icons/chevron-left";
import { createFileRoute, Link } from "@tanstack/solid-router";
import { type } from "arktype";
import { Match, Switch } from "solid-js";
import { DocumentFormat } from "../../../../bookmarks/codec";
import { useI18n } from "../../../../i18n";
import { syncDirectionSchema } from "../../../../sync";
import { FileTransfer, ImportFormat } from "../-file-transfer";
import { LoadFailure, TreeSkeleton } from "../-library-pane";
import { useLibraryTree, useRefreshLibrary } from "../-library-queries";

const transferSearchSchema = type({
	"folderId?": "string | undefined",
	"peerId?": "string | undefined",
	"direction?": syncDirectionSchema.or("undefined"),
	"inputFormat?": type
		.enumerated(...Object.values(ImportFormat))
		.or("undefined"),
	"outputFormat?": type
		.enumerated(...Object.values(DocumentFormat))
		.or("undefined"),
});

export const Route = createFileRoute("/_app/libraries/$libraryId/transfer")({
	staticData: { resume: true },
	// A target or direction change ends the task, even if only the query string changed.
	loaderDeps: ({ search }) => ({
		folderId: search.folderId,
		peerId: search.peerId,
		direction: search.direction,
	}),
	validateSearch: transferSearchSchema.onUndeclaredKey("delete"),
	component: LibraryTransferRoute,
});

function LibraryTransferRoute() {
	const { t } = useI18n();
	const params = Route.useParams();
	const search = Route.useSearch();
	const { query, tree } = useLibraryTree(() => ({
		libraryId: params().libraryId,
	}));
	const refreshLibrary = useRefreshLibrary();

	return (
		<Switch fallback={<TreeSkeleton />}>
			<Match when={query.error}>
				{(error) => (
					<LoadFailure
						message={error().message}
						onRetry={() => void query.refetch()}
						title={t("common.libraryCouldNotLoaded")}
					/>
				)}
			</Match>
			<Match when={tree()}>
				{(tree) => (
					<section
						aria-labelledby="library-transfer-title"
						class="h-full overflow-y-auto overscroll-contain"
					>
						<div class="form-stack page-gutter page-sections max-w-3xl">
							<div class="control-stack">
								<Link
									class="btn btn-ghost btn-sm -ml-2 justify-self-start"
									params={{
										libraryId: params().libraryId,
										folderId: search().folderId,
									}}
									to="/libraries/$libraryId/{-$folderId}"
								>
									<ChevronLeft aria-hidden="true" class="size-4" />
									{t("libraries.backToBookmarks")}
								</Link>
								<h2
									class="serif text-[1.375rem] leading-snug"
									id="library-transfer-title"
								>
									{t("libraries.importOrExport")}
								</h2>
							</div>
							<div class="surface panel-padding @container/transfer">
								<FileTransfer
									libraryId={params().libraryId}
									onPlanApplied={() => refreshLibrary(params().libraryId)}
									tree={tree()}
								/>
							</div>
						</div>
					</section>
				)}
			</Match>
		</Switch>
	);
}
