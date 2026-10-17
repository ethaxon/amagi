import {
	createRouter,
	type RouterHistory,
	RouterProvider,
} from "@tanstack/solid-router";
import { Loading, untrack } from "solid-js";
import { AppNotFoundComponent } from "./components/layout/app-not-found";
import type { AppServices } from "./infra/app";
import { AppServicesProvider } from "./infra/app";
import { routeTree } from "./routeTree.gen";

type AppCoreRouterHistory = RouterHistory;

export interface CreateAppCoreRouterOptions {
	services: AppServices;
	history?: AppCoreRouterHistory;
}

function createAppCoreRouter({
	history,
	services,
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
	history?: AppCoreRouterHistory;
}

export function AppCore(props: AppCoreOptions) {
	const router = untrack(() =>
		createAppCoreRouter({
			history: props.history,
			services: props.services,
		}),
	);

	return (
		<AppServicesProvider services={props.services}>
			<Loading fallback={<AppCoreLoadingFallback />}>
				<RouterProvider router={router} />
			</Loading>
		</AppServicesProvider>
	);
}

function AppCoreLoadingFallback() {
	return (
		<div class="min-h-dvh bg-base-200 px-4 py-6 text-base-content sm:px-6 lg:px-8">
			<div class="card mx-auto w-full max-w-4xl border border-base-300 bg-base-100 shadow-sm">
				<div class="card-body gap-3">
					<p class="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
						Amagi
					</p>
					<h1 class="card-title text-xl tracking-tight">Loading workspace</h1>
					<p class="text-base-content/70 text-sm">
						Waiting for client settings, endpoint state, and auth session to
						settle.
					</p>
				</div>
			</div>
		</div>
	);
}
