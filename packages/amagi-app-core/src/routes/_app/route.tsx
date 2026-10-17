import { createFileRoute, Outlet, redirect } from "@tanstack/solid-router";
import { requireAuthenticatedRoute } from "../../infra/auth/guards";

export const Route = createFileRoute("/_app")({
	component: AppLayoutRoute,
	async beforeLoad({ context }) {
		const redirectTo = await requireAuthenticatedRoute(context.services);
		if (redirectTo) {
			throw redirect({ to: redirectTo });
		}
	},
});

function AppLayoutRoute() {
	return <Outlet />;
}
