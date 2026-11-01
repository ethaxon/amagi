import { createFileRoute } from "@tanstack/solid-router";

/** Only an address: no folder means the root. The pane above shows either. */
export const Route = createFileRoute(
	"/_app/libraries/$libraryId/_browse/{-$folderId}",
)({
	staticData: { resume: true },
});
