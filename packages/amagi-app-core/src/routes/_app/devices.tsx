import { RoutePlaceholder } from "@ethaxon/amagi-app-core/components/layout/route-placeholder";
import { createFileRoute } from "@tanstack/solid-router";

export const Route = createFileRoute("/_app/devices")({
	component: DevicesRoute,
});

function DevicesRoute() {
	return (
		<RoutePlaceholder
			description="Devices becomes a first-class route in the shared shell, ready to consume a host-provided capability and status adapter."
			eyebrow="Devices"
			title="Client and device inventory"
		/>
	);
}
