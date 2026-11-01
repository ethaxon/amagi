import { createFileRoute, useNavigate } from "@tanstack/solid-router";
import { useContext } from "solid-js";
import { LibraryPane } from "../../../libraries/-library-pane";
import { VaultAccessContext } from "../../-access";
export const Route = createFileRoute(
	"/_app/vault/libraries/$vaultLibraryId/{-$folderId}",
)({ component: VaultBookmarks });
function VaultBookmarks() {
	const navigate = useNavigate();
	const access = useContext(VaultAccessContext);
	if (!access) throw new Error("Missing vault access");
	const params = Route.useParams();
	const search = Route.useSearch();
	const place = () => ({
		nodeId: search().nodeId,
		deleted: search().deleted,
		starred: search().starred,
		folderId: params().folderId,
	});
	return (
		<LibraryPane
			libraryId={params().vaultLibraryId}
			onPlaceChange={(update, options) => {
				const { folderId, ...view } = update(place());
				void navigate({
					...options,
					params: { vaultLibraryId: params().vaultLibraryId, folderId },
					search: view,
					to: "/vault/libraries/$vaultLibraryId/{-$folderId}",
				});
			}}
			place={place()}
			vault={access}
		/>
	);
}
