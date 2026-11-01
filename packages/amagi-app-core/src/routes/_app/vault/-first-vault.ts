import { redirect } from "@tanstack/solid-router";
import { vaultLibrariesQuery } from "../../../api-client/vault-queries";
import { listForRedirect } from "../../../app/list-for-redirect";
import type { AppRouterContext } from "../../__root";
import type { LibraryBrowseLocation } from "../libraries/-browse-location";

/** Both `/vault` and `/vault/libraries` leave the vault unsaid. */
export async function redirectToFirstVault({
	context,
	search,
}: {
	context: AppRouterContext;
	search: Omit<LibraryBrowseLocation, "folderId">;
}) {
	const rows = await listForRedirect({ context, query: vaultLibrariesQuery });
	const first = rows?.find((row) => row.kind === "vault");
	if (first) {
		throw redirect({
			params: { vaultLibraryId: first.id, folderId: undefined },
			replace: true,
			search,
			to: "/vault/libraries/$vaultLibraryId/{-$folderId}",
		});
	}
}
