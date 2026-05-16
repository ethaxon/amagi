import type { AmagiAppShellRoute } from "@ethaxon/amagi-bookmark-ui";

export const dashboardShellRoutes = [
	{
		id: "libraries",
		label: "Libraries",
		icon: "libraries",
		description: "Bookmark tree and library CRUD",
	},
	{
		id: "search",
		label: "Search",
		icon: "search",
		description: "Filter the loaded bookmark tree",
	},
	{
		id: "sync",
		label: "Sync",
		icon: "sync",
		description: "Manual profile sync entry points",
	},
	{
		id: "transfers",
		label: "Transfers",
		icon: "transfers",
		description: "HTML import and export",
	},
	{
		id: "settings",
		label: "Settings",
		icon: "settings",
		description: "Auth, API, and dev fallback controls",
	},
	{
		id: "vault",
		label: "Vault",
		icon: "vault",
		description: "Encrypted vault integration is out of scope for Iter18",
		disabled: true,
		badge: "Later",
	},
	{
		id: "conflicts",
		label: "Conflicts",
		icon: "conflicts",
		description: "Conflict center is reserved for a later iteration",
		disabled: true,
		badge: "Later",
	},
] satisfies AmagiAppShellRoute[];

export type DashboardRouteId = (typeof dashboardShellRoutes)[number]["id"];

export function routeIdToPath(routeId: DashboardRouteId) {
	return routeId === "libraries" ? "/" : `/${routeId}`;
}

export function pathToRouteId(pathname: string): DashboardRouteId {
	const route = dashboardShellRoutes.find(
		(candidate) => routeIdToPath(candidate.id) === pathname,
	);
	return route?.id ?? "libraries";
}
