import { RoutePlaceholder } from "@ethaxon/amagi-app-core/components/layout/route-placeholder";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/conflicts")({
	component: ConflictsRoute,
});

function ConflictsRoute() {
	return (
		<RoutePlaceholder
			description="Conflicts now has a stable route slot in the shared app shell, ready for preview and resolution flows once the data layer is migrated."
			eyebrow="Conflicts"
			title="Conflict center"
		/>
	);
}
