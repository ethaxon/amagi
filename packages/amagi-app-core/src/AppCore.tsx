import {
	createRouter,
	type RouterHistory,
	RouterProvider,
} from "@tanstack/react-router";
import type { ReflectiveInjector } from "injection-js";
import { useMemo } from "react";
import { AppNotFoundComponent } from "./components/layout/app-not-found";
import { AppCoreInjectorProvider } from "./infra/injector";
import { routeTree } from "./routeTree.gen";

type AppCoreRouterHistory = RouterHistory;

export interface CreateAppCoreRouterOptions {
	injector: ReflectiveInjector;
	history?: AppCoreRouterHistory;
}

function createAppCoreRouter({
	history,
	injector,
}: CreateAppCoreRouterOptions) {
	return createRouter({
		routeTree,
		history,
		defaultPreload: "intent",
		defaultStaleTime: 5000,
		scrollRestoration: true,
		defaultNotFoundComponent: AppNotFoundComponent,
		notFoundMode: "root",
		context: {
			injector,
		},
	});
}

// Register the router instance for type safety
declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof createAppCoreRouter>;
	}
}

export interface AppCoreOptions {
	injector: ReflectiveInjector;
	history?: AppCoreRouterHistory;
}

export function AppCore({ history, injector }: AppCoreOptions) {
	const router = useMemo(
		() => createAppCoreRouter({ history, injector }),
		[history, injector],
	);
	return (
		<AppCoreInjectorProvider injector={injector}>
			<RouterProvider router={router} />
		</AppCoreInjectorProvider>
	);
}
