import { AppLayout } from "@ethaxon/amagi-app-core/components/layout/app-layout";
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router";
import { TanStackRouterDevtools } from "@tanstack/react-router-devtools";
import type { Injector } from "injection-js";

const RootLayout = () => (
	<>
		<AppLayout>
			<Outlet />
		</AppLayout>
		<TanStackRouterDevtools />
	</>
);

export interface AppRouterContext {
	injector: Injector;
}

export const Route = createRootRouteWithContext<AppRouterContext>()({
	component: RootLayout,
});
