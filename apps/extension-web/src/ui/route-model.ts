import type { AmagiAppShellRoute } from "@ethaxon/amagi-bookmark-ui";

export const extensionShellRoutes = [
	{
		id: "libraries",
		label: "Libraries",
		icon: "libraries",
		description: "Cloud bookmark tree",
	},
	{
		id: "search",
		label: "Search",
		icon: "search",
		description: "Find bookmarks",
	},
	{
		id: "sync",
		label: "Sync",
		icon: "sync",
		description: "Preview and apply",
	},
	{
		id: "transfers",
		label: "Transfers",
		icon: "transfers",
		description: "HTML import/export",
	},
	{
		id: "native-transfer",
		label: "Native",
		icon: "native-transfer",
		description: "Browser bookmarks",
	},
	{
		id: "settings",
		label: "Settings",
		icon: "settings",
		description: "Auth and config",
	},
] satisfies AmagiAppShellRoute[];

export type ExtensionRouteId = (typeof extensionShellRoutes)[number]["id"];

export type ExtensionSurface = "popup" | "options" | "sidepanel";

const extensionRouteIds = new Set<string>(
	extensionShellRoutes.map((route) => route.id),
);

export function routeIdToPath(routeId: ExtensionRouteId): string {
	return routeId === "libraries" ? "/" : `/${routeId}`;
}

export function pathToRouteId(pathname: string): ExtensionRouteId {
	const routeId = pathname.replace(/^\/+|\/+$/gu, "") || "libraries";
	return extensionRouteIds.has(routeId)
		? (routeId as ExtensionRouteId)
		: "libraries";
}

export function defaultRouteForSurface(
	surface: ExtensionSurface,
): ExtensionRouteId {
	return surface === "popup" ? "libraries" : "settings";
}
