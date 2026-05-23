import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { requireAuthenticatedRoute } from "../../infra/auth/guards";

export const Route = createFileRoute("/_app")({
	component: AppLayoutRoute,
	async beforeLoad({ context }) {
		const redirectTo = await requireAuthenticatedRoute(context.injector);
		if (redirectTo) {
			throw redirect({ to: redirectTo });
		}
	},
});

function AppLayoutRoute() {
	return <Outlet />;
}
