import { RoutePlaceholder } from "@ethaxon/amagi-app-core/components/layout/route-placeholder";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/vault")({
	component: VaultRoute,
});

function VaultRoute() {
	return (
		<RoutePlaceholder
			description="Vault stays isolated as its own route group instead of leaking into normal library screens. Unlock and audit surfaces will land here."
			eyebrow="Vault"
			title="Vault workspace"
		/>
	);
}
