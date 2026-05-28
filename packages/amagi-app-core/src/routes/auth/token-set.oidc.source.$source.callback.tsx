import { createFileRoute, redirect } from "@tanstack/react-router";
import { resolveAuthCallbackRedirect } from "../../infra/auth/guards";

export const Route = createFileRoute(
	"/auth/token-set/oidc/source/$source/callback",
)({
	component: AuthCallbackPendingRoute,
	async beforeLoad({ context }) {
		throw redirect({
			to: await resolveAuthCallbackRedirect(context.injector),
			replace: true,
		});
	},
});

function AuthCallbackPendingRoute() {
	return (
		<div className="rounded-xl border border-border/70 bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
			Completing sign-in...
		</div>
	);
}
