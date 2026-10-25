import { createRootRouteWithContext, Outlet } from "@tanstack/solid-router";
import { Loading, lazy } from "solid-js";
import { Toaster } from "solid-sonner";
import { type AppServices, useAppServices } from "../app";
import { AppLayout } from "../components/layout/app-layout";

const RouterDevtools =
	import.meta.env.DEV && !import.meta.env.VITEST
		? lazy(() => import("@tanstack/solid-router-devtools"), {
				export: "TanStackRouterDevtools",
			})
		: null;

function RootLayout() {
	const { currentSettings: settings, hostConfig } = useAppServices();
	const showDevtools = RouterDevtools !== null && !hostConfig.openInFullPage;

	return (
		<>
			<AppLayout>
				<Outlet />
			</AppLayout>
			<Toaster
				closeButton
				mobileOffset={{ bottom: "4.5rem" }}
				position="bottom-center"
				theme={settings().theme}
			/>
			{showDevtools ? (
				<Loading fallback={null}>
					<RouterDevtools position="bottom-right" />
				</Loading>
			) : null}
		</>
	);
}

export interface AppRouterContext {
	services: AppServices;
}

export const Route = createRootRouteWithContext<AppRouterContext>()({
	component: RootLayout,
});
