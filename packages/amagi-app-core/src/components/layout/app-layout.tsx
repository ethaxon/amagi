import { Badge } from "@ethaxon/amagi-app-core/components/ui/badge";
import { Button } from "@ethaxon/amagi-app-core/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@ethaxon/amagi-app-core/components/ui/card";
import { Separator } from "@ethaxon/amagi-app-core/components/ui/separator";
import {
	connectionStatusLabel,
	connectionStatusTone,
	useAppCoreHostConfig,
} from "@ethaxon/amagi-app-core/infra/app";
import {
	useAppCoreIsAuthenticated,
	useAppCoreSelectedAuthSession,
} from "@ethaxon/amagi-app-core/infra/auth";
import {
	useAppCoreConnectionMessage,
	useAppCoreConnectionStatus,
} from "@ethaxon/amagi-app-core/infra/endpoints";
import { useAppCoreSettings } from "@ethaxon/amagi-app-core/infra/settings";
import { cn } from "@ethaxon/amagi-app-core/infra/utils";
import { Link, useLocation } from "@tanstack/react-router";
import {
	BookMarked,
	CloudCog,
	Globe,
	Search,
	Settings2,
	Shield,
	TriangleAlert,
	Waypoints,
} from "lucide-react";

const primaryNavigation = [
	{
		id: "welcome",
		label: "Welcome",
		to: "/welcome",
		requiresAuth: false,
		icon: Globe,
	},
	{
		id: "libraries",
		label: "Libraries",
		to: "/libraries",
		requiresAuth: true,
		icon: BookMarked,
	},
	{
		id: "search",
		label: "Search",
		to: "/search",
		requiresAuth: true,
		icon: Search,
	},
	{
		id: "devices",
		label: "Devices",
		to: "/devices",
		requiresAuth: true,
		icon: Waypoints,
	},
	{
		id: "sync",
		label: "Sync",
		to: "/sync",
		requiresAuth: true,
		icon: CloudCog,
	},
	{
		id: "vault",
		label: "Vault",
		to: "/vault",
		requiresAuth: true,
		icon: Shield,
	},
	{
		id: "conflicts",
		label: "Conflicts",
		to: "/conflicts",
		requiresAuth: true,
		icon: TriangleAlert,
	},
	{
		id: "client-settings",
		label: "Client Settings",
		to: "/client-settings",
		requiresAuth: false,
		icon: Settings2,
	},
] as const;

export function AppLayout({ children }: { children: React.ReactNode }) {
	const location = useLocation();
	const hostConfig = useAppCoreHostConfig();
	const connectionStatus = useAppCoreConnectionStatus();
	const connectionMessage = useAppCoreConnectionMessage();
	const settings = useAppCoreSettings();
	const authenticated = useAppCoreIsAuthenticated();
	const selectedSession = useAppCoreSelectedAuthSession();
	const activeSession = authenticated ? selectedSession : null;

	const navigation = primaryNavigation.filter(
		(item) => !item.requiresAuth || authenticated,
	);

	return (
		<div className="min-h-dvh bg-[radial-gradient(circle_at_top,_hsl(var(--primary)/0.12),_transparent_32%),linear-gradient(180deg,_hsl(var(--background)),_hsl(var(--muted)/0.35))]">
			<header className="border-b border-border/60 bg-background/80 backdrop-blur">
				<div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-5 sm:px-6 lg:flex-row lg:items-end lg:justify-between lg:px-8">
					<div className="space-y-2">
						<p className="font-medium text-[0.72rem] tracking-[0.28em] text-primary uppercase">
							{hostConfig.shellEyebrow}
						</p>
						<div className="space-y-1">
							<h1 className="font-heading text-2xl tracking-tight">
								{hostConfig.shellTitle}
							</h1>
							<p className="max-w-2xl text-sm text-muted-foreground">
								{hostConfig.shellDescription}
							</p>
						</div>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<Badge variant={connectionStatusTone(connectionStatus)}>
							{connectionStatusLabel(connectionStatus)}
						</Badge>
						{activeSession ? (
							<Badge variant="secondary">{activeSession.displayName}</Badge>
						) : null}
						<Button asChild size="sm" variant="outline">
							<Link to="/client-settings">Configure client</Link>
						</Button>
					</div>
				</div>
			</header>
			<nav
				aria-label="Compact navigation"
				className="mx-auto flex max-w-7xl gap-2 overflow-x-auto px-4 pt-4 pb-2 sm:px-6 lg:hidden"
				data-slot="compact-nav"
			>
				{navigation.map((item) => {
					const Icon = item.icon;
					const active =
						location.pathname === item.to ||
						location.pathname.startsWith(`${item.to}/`);
					return (
						<Button
							asChild
							className={cn("shrink-0 gap-2")}
							key={`compact-${item.id}`}
							size="sm"
							variant={active ? "secondary" : "ghost"}
						>
							<Link to={item.to}>
								<Icon className="size-4" />
								{item.label}
							</Link>
						</Button>
					);
				})}
			</nav>
			<div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[17rem_minmax(0,1fr)] lg:px-8">
				<aside className="hidden min-w-0 space-y-4 lg:block">
					<Card>
						<CardHeader>
							<CardTitle>Navigate</CardTitle>
							<CardDescription>
								Public routes stay visible before sign-in. Protected routes
								appear only after the runtime confirms an authenticated session.
							</CardDescription>
						</CardHeader>
						<CardContent className="space-y-2">
							{navigation.map((item) => {
								const Icon = item.icon;
								const active =
									location.pathname === item.to ||
									location.pathname.startsWith(`${item.to}/`);
								return (
									<Button
										asChild
										className={cn("w-full justify-start gap-2")}
										key={item.id}
										variant={active ? "secondary" : "ghost"}
									>
										<Link to={item.to}>
											<Icon className="size-4" />
											{item.label}
										</Link>
									</Button>
								);
							})}
						</CardContent>
					</Card>
					<Card className="bg-muted/40">
						<CardHeader>
							<CardTitle>Runtime status</CardTitle>
							<CardDescription>
								{connectionMessage ??
									"Client settings and auth sessions are now modeled as shared runtime state."}
							</CardDescription>
						</CardHeader>
						<CardContent className="space-y-3 text-sm">
							<div className="flex items-center justify-between gap-3">
								<span className="text-muted-foreground">API base URL</span>
								<span className="max-w-[11rem] truncate font-medium">
									{settings.apiBaseUrl || "Not configured"}
								</span>
							</div>
							<Separator />
							<div className="flex items-center justify-between gap-3">
								<span className="text-muted-foreground">Enabled sources</span>
								<span className="font-medium">
									{settings.enabledAuthSources.length}
								</span>
							</div>
							<div className="flex items-center justify-between gap-3">
								<span className="text-muted-foreground">Active session</span>
								<span className="font-medium">
									{activeSession?.displayName ?? "None"}
								</span>
							</div>
						</CardContent>
					</Card>
				</aside>
				<main className="min-w-0 space-y-6">{children}</main>
			</div>
		</div>
	);
}
