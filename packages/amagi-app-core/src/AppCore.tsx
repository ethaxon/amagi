import {
	createRouter,
	type RouterHistory,
	RouterProvider,
} from "@tanstack/react-router";
import type { Injector } from "injection-js";
import { Suspense, useEffect, useMemo } from "react";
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
			<Suspense fallback={<AppCoreLoadingFallback />}>
				<RouterProvider router={router} />
			</Suspense>
		</AppCoreInjectorProvider>
	);
}

function AppCoreLoadingFallback() {
	return (
		<div className="min-h-dvh bg-background px-4 py-6 text-foreground sm:px-6 lg:px-8">
			<div className="mx-auto flex w-full max-w-4xl flex-col gap-3 rounded-2xl border border-border/70 bg-card/80 p-6 shadow-sm">
				<p className="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Amagi
				</p>
				<h1 className="font-heading text-xl tracking-tight">
					Loading workspace
				</h1>
				<p className="text-muted-foreground text-sm">
					Waiting for client settings, endpoint state, and auth runtime to
					settle.
				</p>
			</div>
		</div>
	);
}
