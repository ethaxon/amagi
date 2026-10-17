import { createFileRoute, redirect } from "@tanstack/solid-router";
import { resolveAuthCallbackRedirect } from "../../infra/auth/guards";

export const Route = createFileRoute(
	"/auth/token-set/oidc/source/$source/callback",
)({
	component: AuthCallbackPendingRoute,
	async beforeLoad({ context }) {
		throw redirect({
			to: await resolveAuthCallbackRedirect(context.services),
			replace: true,
		});
	},
});

function AuthCallbackPendingRoute() {
	return (
		<div class="alert alert-info alert-soft text-sm">
			<span>Completing sign-in...</span>
		</div>
	);
}
