import { AppLayout } from "@ethaxon/amagi-app-core/components/layout/app-layout";
import { createRootRouteWithContext, Outlet } from "@tanstack/solid-router";
import { TanStackRouterDevtools } from "@tanstack/solid-router-devtools";
import { Toaster } from "solid-sonner";
import type { AppServices } from "../infra/app";

function RootLayout() {
	return (
		<>
			<AppLayout>
				<Outlet />
			</AppLayout>
			<Toaster />
			<TanStackRouterDevtools />
		</>
	);
}

export interface AppRouterContext {
	services: AppServices;
}

export const Route = createRootRouteWithContext<AppRouterContext>()({
	component: RootLayout,
});
