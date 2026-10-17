import { createFileRoute, redirect } from "@tanstack/solid-router";

export const Route = createFileRoute("/_app/")({
	beforeLoad({ context }) {
		throw redirect({
			to: context.services.hostConfig.authenticatedHomePath,
		});
	},
	component: RedirectToHomeRoute,
});

function RedirectToHomeRoute() {
	return null;
}
