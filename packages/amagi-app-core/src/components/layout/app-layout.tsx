import {
	connectionStatusLabel,
	connectionStatusTone,
	useAppCoreHostConfig,
} from "@ethaxon/amagi-app-core/infra/app";
import { useAppCoreIsAuthenticated } from "@ethaxon/amagi-app-core/infra/auth";
import {
	useAppCoreConnectionMessage,
	useAppCoreConnectionStatus,
	useAppCoreEndpointSnapshot,
} from "@ethaxon/amagi-app-core/infra/endpoints";
import { useAppCoreSettings } from "@ethaxon/amagi-app-core/infra/settings";
import {
	BookMarked,
	CloudCog,
	Globe,
	Search,
	Settings2,
	Shield,
	TriangleAlert,
	Waypoints,
} from "@lucide/solid";
import type { JSX } from "@solidjs/web";
import { Link, useLocation } from "@tanstack/solid-router";
import { createMemo, For, Show } from "solid-js";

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

export function AppLayout(props: { children?: JSX.Element }) {
	const location = useLocation();
	const hostConfig = useAppCoreHostConfig();
	const connectionStatus = useAppCoreConnectionStatus();
	const connectionMessage = useAppCoreConnectionMessage();
	const endpointSnapshot = useAppCoreEndpointSnapshot();
	const settings = useAppCoreSettings();
	const authenticated = useAppCoreIsAuthenticated();

	const activeSessionDisplayName = createMemo(() => {
		if (!authenticated()) {
			return null;
		}
		const currentSettings = settings();
		return (
			endpointSnapshot().meta?.oidcSources.find(
				(entry) => entry.source === currentSettings.selectedAuthSource,
			)?.displayName ?? currentSettings.selectedAuthSource
		);
	});

	const navigation = createMemo(() =>
		primaryNavigation.filter((item) => !item.requiresAuth || authenticated()),
	);

	function isActivePath(to: string): boolean {
		const pathname = location().pathname;
		return pathname === to || pathname.startsWith(`${to}/`);
	}

	return (
		<div class="min-h-dvh bg-base-200/60 text-base-content">
			<header class="border-b border-base-300 bg-base-100/90 backdrop-blur">
				<div class="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-5 sm:px-6 lg:flex-row lg:items-end lg:justify-between lg:px-8">
					<div class="space-y-2">
						<p class="font-medium text-[0.72rem] tracking-[0.28em] text-primary uppercase">
							{hostConfig.shellEyebrow}
						</p>
						<div class="space-y-1">
							<h1 class="font-heading font-semibold text-2xl tracking-tight">
								{hostConfig.shellTitle}
							</h1>
							<p class="max-w-2xl text-base-content/70 text-sm">
								{hostConfig.shellDescription}
							</p>
						</div>
					</div>
					<div class="flex flex-wrap items-center gap-2">
						<span
							class={[
								"badge badge-sm",
								connectionStatusTone(connectionStatus()),
							]}
						>
							{connectionStatusLabel(connectionStatus())}
						</span>
						<Show when={activeSessionDisplayName()}>
							{(displayName) => (
								<span class="badge badge-secondary badge-sm">
									{displayName()}
								</span>
							)}
						</Show>
						<Link class="btn btn-outline btn-sm" to="/client-settings">
							Configure client
						</Link>
					</div>
				</div>
			</header>
			<nav
				aria-label="Compact navigation"
				class="mx-auto flex max-w-7xl gap-2 overflow-x-auto px-4 pt-4 pb-2 sm:px-6 lg:hidden"
				data-slot="compact-nav"
			>
				<For each={navigation()}>
					{(item) => {
						const Icon = item.icon;
						return (
							<Link
								class={[
									"btn btn-sm shrink-0 gap-2",
									isActivePath(item.to) ? "btn-secondary" : "btn-ghost",
								]}
								to={item.to}
							>
								<Icon class="size-4" />
								{item.label}
							</Link>
						);
					}}
				</For>
			</nav>
			<div class="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[17rem_minmax(0,1fr)] lg:px-8">
				<aside class="hidden min-w-0 space-y-4 lg:block">
					<div class="card border border-base-300 bg-base-100 shadow-xs">
						<div class="card-body gap-3 p-5">
							<div class="space-y-1">
								<h2 class="card-title text-base">Navigate</h2>
								<p class="text-base-content/70 text-xs">
									Public routes stay visible before sign-in. Protected routes
									appear only after the client confirms an authenticated
									session.
								</p>
							</div>
							<ul class="menu w-full gap-1 p-0">
								<For each={navigation()}>
									{(item) => {
										const Icon = item.icon;
										return (
											<li>
												<Link
													class={[
														"gap-2",
														{ "menu-active": isActivePath(item.to) },
													]}
													to={item.to}
												>
													<Icon class="size-4" />
													{item.label}
												</Link>
											</li>
										);
									}}
								</For>
							</ul>
						</div>
					</div>
					<div class="card border border-base-300 bg-base-100/80 shadow-xs">
						<div class="card-body gap-3 p-5">
							<div class="space-y-1">
								<h2 class="card-title text-base">Client status</h2>
								<p class="text-base-content/70 text-xs">
									{connectionMessage() ??
										"Client settings and auth sessions are managed as shared client state."}
								</p>
							</div>
							<div class="space-y-2 text-sm">
								<div class="flex items-center justify-between gap-3">
									<span class="text-base-content/70">API base URL</span>
									<span class="max-w-[11rem] truncate font-medium">
										{settings().apiBaseUrl || "Not configured"}
									</span>
								</div>
								<div class="divider my-1" />
								<div class="flex items-center justify-between gap-3">
									<span class="text-base-content/70">Enabled sources</span>
									<span class="font-medium">
										{settings().enabledAuthSources.length}
									</span>
								</div>
								<div class="flex items-center justify-between gap-3">
									<span class="text-base-content/70">Active session</span>
									<span class="font-medium">
										{activeSessionDisplayName() ?? "None"}
									</span>
								</div>
							</div>
						</div>
					</div>
				</aside>
				<main class="min-w-0 space-y-6">{props.children}</main>
			</div>
		</div>
	);
}
