import { createFileRoute, Navigate, redirect } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { listForRedirect } from "../../../app/list-for-redirect";
import { TreeSkeleton } from "./-library-pane";
import { librariesQuery, useLibraries } from "./-library-queries";

/** Libraries without saying which: the first one, or the form to create it. */
export const Route = createFileRoute("/_app/libraries/")({
	async beforeLoad({ context }) {
		const rows = await listForRedirect({ context, query: librariesQuery });
		if (!rows) return;
		const first = rows.find((row) => row.kind === "normal");
		throw first
			? redirect({
					params: { libraryId: first.id, folderId: undefined },
					replace: true,
					to: "/libraries/$libraryId/{-$folderId}",
				})
			: redirect({ replace: true, to: "/libraries/new" });
	},
	component: UnreadLibrariesRoute,
});

/** Stays only while the list cannot be read; the layout offers the retry. */
function UnreadLibrariesRoute() {
	const { query } = useLibraries();
	return (
		<Show fallback={<TreeSkeleton />} when={query.isSuccess}>
			<Navigate replace to="/libraries" />
		</Show>
	);
}
