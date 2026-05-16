import {
	createRootRoute,
	createRoute,
	createRouter,
} from "@tanstack/react-router";

import { App } from "../App";
import { dashboardShellRoutes } from "./route-model";

const rootRoute = createRootRoute({
	component: App,
});

const routeNodes = dashboardShellRoutes
	.filter((route) => route.id !== "libraries")
	.map((route) =>
		createRoute({
			getParentRoute: () => rootRoute,
			path: route.id,
			component: () => null,
		}),
	);

const routeTree = rootRoute.addChildren(routeNodes);

export const dashboardRouter = createRouter({ routeTree });

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof dashboardRouter;
	}
}
