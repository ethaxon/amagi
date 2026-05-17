import { requireAuthenticatedRoute } from "@ethaxon/amagi-app-core/infra/auth/guards";
import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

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
