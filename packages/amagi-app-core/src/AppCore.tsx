import {
	createRouter,
	type RouterHistory,
	RouterProvider,
} from "@tanstack/solid-router";
import { Loading, untrack } from "solid-js";
import type { AppServices } from "./app";
import { AppServicesProvider } from "./app";
import { AppNotFoundComponent } from "./components/layout/app-not-found";
import { BootScreen } from "./components/layout/boot-screen";
import { routeTree } from "./routeTree.gen";

type AppCoreRouterHistory = RouterHistory;

export interface CreateAppCoreRouterOptions {
	services: AppServices;
	history: AppCoreRouterHistory;
	scrollRestoration?: boolean;
}

function createAppCoreRouter({
	history,
	scrollRestoration,
	services,
}: CreateAppCoreRouterOptions) {
	return createRouter({
		routeTree,
		history,
		defaultPreload: "intent",
		defaultStaleTime: 5000,
		defaultPendingMs: 0,
		defaultPendingMinMs: 0,
		defaultPendingComponent: () => <BootScreen title="Opening Amagi" />,
		// Memory history surfaces (extension popup/sidepanel) lock scrolling to
		// internal panes; calling window.scrollTo shifts the fixed shell.
		scrollRestoration: scrollRestoration ?? false,
		defaultNotFoundComponent: AppNotFoundComponent,
		notFoundMode: "root",
		context: {
			services,
		},
	});
}

// Register the router instance for type safety
declare module "@tanstack/solid-router" {
	interface Register {
		router: ReturnType<typeof createAppCoreRouter>;
	}
}

export interface AppCoreOptions {
	services: AppServices;
	history: AppCoreRouterHistory;
	scrollRestoration?: boolean;
}

export function AppCore(props: AppCoreOptions) {
	const router = untrack(() =>
		createAppCoreRouter({
			history: props.history,
			scrollRestoration: props.scrollRestoration,
			services: props.services,
		}),
	);

	return (
		<AppServicesProvider services={props.services}>
			<Loading fallback={<BootScreen title="Opening Amagi" />}>
				<RouterProvider router={router} />
			</Loading>
		</AppServicesProvider>
	);
}
