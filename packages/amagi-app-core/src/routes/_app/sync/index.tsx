import ArrowRightLeft from "@lucide/solid/icons/arrow-right-left";
import {
	createFileRoute,
	Link,
	Navigate,
	redirect,
} from "@tanstack/solid-router";
import { Show } from "solid-js";
import { listForRedirect } from "../../../app/list-for-redirect";
import { EmptyState } from "../../../components/ui/empty-state";
import { useI18n } from "../../../i18n";
import { syncProfilesQuery, useSyncProfiles } from "../-sync/profile-queries";

/** Sync without saying which profile: the first one, or how to make it. */
export const Route = createFileRoute("/_app/sync/")({
	// Without a profile this is a page of its own: folders still sync on it.
	staticData: { resume: true },
	async beforeLoad({ context }) {
		const first = (
			await listForRedirect({ context, query: syncProfilesQuery })
		)?.at(0);
		if (first) {
			throw redirect({
				params: { profileId: first.id },
				replace: true,
				to: "/sync/$profileId",
			});
		}
	},
	component: NoSyncProfileRoute,
});

/** Stays while there is none, or while the list cannot be read. */
function NoSyncProfileRoute() {
	const { t } = useI18n();
	const { profiles } = useSyncProfiles();
	return (
		<Show
			fallback={
				<EmptyState
					actions={
						<Link class="btn btn-primary" to="/sync/new">
							{t("sync.createAProfile")}
						</Link>
					}
					icon={<ArrowRightLeft />}
					title={t("sync.noSyncProfilesYet")}
				>
					{t("sync.profileSaysWhichPartsLibraries")}
				</EmptyState>
			}
			when={profiles().length > 0}
		>
			<Navigate replace to="/sync" />
		</Show>
	);
}
