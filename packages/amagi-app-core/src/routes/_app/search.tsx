import { RoutePlaceholder } from "@ethaxon/amagi-app-core/components/layout/route-placeholder";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/search")({
	component: SearchRoute,
});

function SearchRoute() {
	return (
		<RoutePlaceholder
			description="Search keeps its own route contract and shell slot. It will move to shared TanStack Query loaders instead of host-local component effects."
			eyebrow="Search"
			title="Search workspace"
		/>
	);
}
