import {
	createFileRoute,
	useNavigate,
	useParams,
} from "@tanstack/solid-router";
import { browseSearchSchema } from "../../-browse-location";
import { LibraryPane } from "../../-library-pane";

/**
 * The library's bookmarks. The folder in the address only says which of them to
 * list, so moving between folders keeps the pane and a bookmark being added.
 */
export const Route = createFileRoute("/_app/libraries/$libraryId/_browse")({
	staticData: { resume: true },
	validateSearch: browseSearchSchema,
	component: LibraryBrowseRoute,
});

function LibraryBrowseRoute() {
	const navigate = useNavigate();
	const params = Route.useParams();
	const address = useParams({ strict: false });
	const search = Route.useSearch();
	const place = () => ({
		nodeId: search().nodeId,
		deleted: search().deleted,
		starred: search().starred,
		folderId: address().folderId,
	});

	return (
		<LibraryPane
			libraryId={params().libraryId}
			onPlaceChange={(update, options) => {
				const { folderId, ...view } = update(place());
				void navigate({
					...options,
					params: { libraryId: params().libraryId, folderId },
					search: view,
					to: "/libraries/$libraryId/{-$folderId}",
				});
			}}
			place={place()}
		/>
	);
}
