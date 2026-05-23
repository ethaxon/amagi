import {
	createRouter,
	type RouterHistory,
	RouterProvider,
} from "@tanstack/react-router";
import type { Injector } from "injection-js";
import { useEffect, useMemo } from "react";
import { AppNotFoundComponent } from "./components/layout/app-not-found";
import { AppCoreInjectorProvider, disposeAppCoreInjector } from "./infra/app";
import { routeTree } from "./routeTree.gen";

type AppCoreRouterHistory = RouterHistory;

export interface CreateAppCoreRouterOptions {
	injector: Injector;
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
	injector: Injector;
	history?: AppCoreRouterHistory;
}

export function AppCore({ history, injector }: AppCoreOptions) {
	const router = useMemo(
		() => createAppCoreRouter({ history, injector }),
		[history, injector],
	);

	useEffect(() => {
		return () => {
			disposeAppCoreInjector(injector);
		};
	}, [injector]);

	return (
		<AppCoreInjectorProvider injector={injector}>
			<RouterProvider router={router} />
		</AppCoreInjectorProvider>
	);
}
