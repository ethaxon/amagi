import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	useNavigate,
} from "@tanstack/react-router";

import { OptionsApp } from "./options";
import { PopupApp } from "./popup";
import {
	type ExtensionRouteId,
	extensionShellRoutes,
	routeIdToPath,
} from "./routes";

export type ExtensionSurface = "options" | "popup" | "sidepanel";

export function createExtensionRouter({
	defaultRouteId,
	surface,
}: {
	defaultRouteId: ExtensionRouteId;
	surface: ExtensionSurface;
}) {
	const rootRoute = createRootRoute({
		component: () => <Outlet />,
	});
	const routeTree = rootRoute.addChildren(
		extensionShellRoutes.map((route) =>
			createRoute({
				getParentRoute: () => rootRoute,
				path: route.id === "libraries" ? "/" : route.id,
				component: () => (
					<ExtensionRouteScreen activeRouteId={route.id} surface={surface} />
				),
			}),
		),
	);

	return createRouter({
		history: createMemoryHistory({
			initialEntries: [routeIdToPath(defaultRouteId)],
		}),
		routeTree,
	});
}

function ExtensionRouteScreen({
	activeRouteId,
	surface,
}: {
	activeRouteId: ExtensionRouteId;
	surface: ExtensionSurface;
}) {
	const navigate = useNavigate();
	const onNavigate = (routeId: ExtensionRouteId) =>
		void navigate({ to: routeIdToPath(routeId) });

	if (surface === "popup") {
		return <PopupApp activeRouteId={activeRouteId} onNavigate={onNavigate} />;
	}

	return <OptionsApp activeRouteId={activeRouteId} onNavigate={onNavigate} />;
}
