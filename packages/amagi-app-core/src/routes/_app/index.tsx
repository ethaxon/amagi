import { resolveAppCoreHostConfig } from "@ethaxon/amagi-app-core/infra/host";
import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/")({
	beforeLoad({ context }) {
		throw redirect({
			to: resolveAppCoreHostConfig(context.injector).authenticatedHomePath,
		});
	},
	component: RedirectToHomeRoute,
});

function RedirectToHomeRoute() {
	return null;
}
