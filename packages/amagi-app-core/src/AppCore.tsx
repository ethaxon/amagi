import { type QueryClient, useQueryClient } from "@tanstack/solid-query";
import {
	createRouter,
	type RouterHistory,
	RouterProvider,
} from "@tanstack/solid-router";
import { Loading, onCleanup, untrack } from "solid-js";
import type { AppServices } from "./app";
import { AppServicesProvider } from "./app";
import { AppNotFoundComponent } from "./components/layout/app-not-found";
import { BootScreen } from "./components/layout/boot-screen";
import { routeTree } from "./routeTree.gen";
import { ViewSessionContext } from "./view-session";
import { observeViewSession } from "./view-session/router";

type AppCoreRouterHistory = RouterHistory;

export interface CreateAppCoreRouterOptions {
	services: AppServices;
	queryClient: QueryClient;
	history: AppCoreRouterHistory;
	scrollRestoration?: boolean;
}

function createAppCoreRouter({
	history,
	queryClient,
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
		defaultPendingComponent: () => <BootScreen />,
		// Memory history surfaces (extension popup/sidepanel) lock scrolling to
		// internal panes; calling window.scrollTo shifts the fixed shell.
		scrollRestoration: scrollRestoration ?? false,
		defaultNotFoundComponent: AppNotFoundComponent,
		notFoundMode: "root",
		context: {
			queryClient,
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
	const queryClient = useQueryClient();
	const router = untrack(() =>
		createAppCoreRouter({
			history: props.history,
			queryClient,
			scrollRestoration: props.scrollRestoration,
			services: props.services,
		}),
	);

	const { viewSession, auth } = untrack(() => props.services);
	const login = auth.loginInvalidated$.subscribe(() => queryClient.clear());
	onCleanup(() => login.unsubscribe());
	onCleanup(observeViewSession(router, viewSession));

	return (
		<ViewSessionContext value={viewSession}>
			<AppServicesProvider services={props.services}>
				<Loading fallback={<BootScreen />}>
					<RouterProvider router={router} />
				</Loading>
			</AppServicesProvider>
		</ViewSessionContext>
	);
}
