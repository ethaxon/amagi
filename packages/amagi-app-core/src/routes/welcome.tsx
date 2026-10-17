import {
	connectionStatusLabel,
	connectionStatusTone,
	useAppCoreHostConfig,
} from "@ethaxon/amagi-app-core/infra/app";
import {
	useAppCoreAuthService,
	useAppCoreIsAuthenticated,
} from "@ethaxon/amagi-app-core/infra/auth";
import {
	ConnectionStatus,
	useAppCoreEndpointSnapshot,
} from "@ethaxon/amagi-app-core/infra/endpoints";
import {
	type ClientSettingsV1,
	useAppCoreSettings,
} from "@ethaxon/amagi-app-core/infra/settings";
import { ArrowRight, LogIn, Settings2 } from "@lucide/solid";
import { createFileRoute, Link, Navigate } from "@tanstack/solid-router";
import { createMemo, For, Match, Show, Switch } from "solid-js";
import { isAppCoreClientSettingsConfigured } from "../infra/settings/utils";

export const Route = createFileRoute("/welcome")({
	component: WelcomeRouteComponent,
});

export type WelcomeState =
	| "needs-configuration"
	| "needs-login"
	| "authenticated";

export function resolveWelcomeState(options: {
	authenticated: boolean;
	settings: Pick<ClientSettingsV1, "apiBaseUrl" | "enabledAuthSources">;
	connectionStatus: ConnectionStatus;
}): WelcomeState {
	if (options.authenticated) {
		return "authenticated";
	}
	if (
		!isAppCoreClientSettingsConfigured(options.settings) ||
		options.connectionStatus !== ConnectionStatus.Reachable
	) {
		return "needs-configuration";
	}
	return "needs-login";
}

export function WelcomeRouteComponent() {
	const hostConfig = useAppCoreHostConfig();
	const authService = useAppCoreAuthService();
	const settings = useAppCoreSettings();
	const endpointSnapshot = useAppCoreEndpointSnapshot();
	const authenticated = useAppCoreIsAuthenticated();

	const state = createMemo(() =>
		resolveWelcomeState({
			authenticated: authenticated(),
			settings: settings(),
			connectionStatus: endpointSnapshot().connectionStatus,
		}),
	);

	const loginSources = createMemo(() => {
		const enabledSources = settings().enabledAuthSources;
		return (endpointSnapshot().meta?.oidcSources ?? []).filter((source) =>
			enabledSources.includes(source.source),
		);
	});

	const sessionDisplayName = createMemo(() => {
		const selected = settings().selectedAuthSource;
		return (
			endpointSnapshot().meta?.oidcSources.find(
				(source) => source.source === selected,
			)?.displayName ?? selected
		);
	});

	return (
		<Show
			fallback={
				<div class="space-y-6">
					<header class="space-y-2">
						<p class="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
							Welcome
						</p>
						<h1 class="font-heading font-semibold text-2xl tracking-tight sm:text-3xl">
							Get this client ready
						</h1>
						<p class="max-w-2xl text-base-content/70 text-sm">
							This page shows only public state. Protected workspaces appear
							once the client is configured, the server is reachable, and a
							session is authenticated.
						</p>
					</header>
					<div class="flex flex-wrap items-center gap-2">
						<span
							class={[
								"badge badge-sm",
								connectionStatusTone(endpointSnapshot().connectionStatus),
							]}
						>
							{connectionStatusLabel(endpointSnapshot().connectionStatus)}
						</span>
						<span
							class={[
								"badge badge-sm",
								state() === "needs-configuration"
									? "badge-outline"
									: state() === "needs-login"
										? "badge-secondary"
										: "badge-primary",
							]}
						>
							{state() === "needs-configuration"
								? "Needs configuration"
								: state() === "needs-login"
									? "Sign-in required"
									: "Authenticated"}
						</span>
					</div>
					<Switch>
						<Match when={state() === "needs-configuration"}>
							<NeedsConfigurationCard
								message={endpointSnapshot().connectionMessage ?? null}
							/>
						</Match>
						<Match when={state() === "needs-login"}>
							<NeedsLoginCard
								message={endpointSnapshot().connectionMessage ?? null}
								onLogin={(source) => {
									void authService.login(source);
								}}
								sources={loginSources()}
							/>
						</Match>
						<Match when={state() === "authenticated"}>
							<AuthenticatedFallbackCard
								homeLabel={hostConfig.authenticatedHomeLabel}
								homePath={hostConfig.authenticatedHomePath}
								sessionName={sessionDisplayName()}
							/>
						</Match>
					</Switch>
				</div>
			}
			when={authenticated()}
		>
			<Navigate replace to={hostConfig.authenticatedHomePath} />
		</Show>
	);
}

function NeedsConfigurationCard(props: { message: string | null }) {
	return (
		<div class="card border border-base-300 bg-base-100 shadow-xs">
			<div class="card-body gap-4">
				<div class="space-y-1">
					<h2 class="card-title text-lg">Configure the client</h2>
					<p class="text-base-content/70 text-sm">
						Open Client Settings to set the API endpoint and check the
						connection. Sign-in only becomes available once the server is
						reachable.
					</p>
				</div>
				<p class="rounded-box border border-base-300 bg-base-200/60 px-4 py-3 text-base-content/75 text-sm">
					{props.message ??
						"No server meta has been loaded yet. The API endpoint may be unset or unreachable."}
				</p>
				<div class="card-actions">
					<Link class="btn btn-primary btn-sm" to="/client-settings">
						<Settings2 class="size-4" />
						Open client settings
					</Link>
				</div>
			</div>
		</div>
	);
}

function NeedsLoginCard(props: {
	message: string | null;
	sources: { source: string; displayName: string }[];
	onLogin: (source: string) => void;
}) {
	return (
		<div class="card border border-base-300 bg-base-100 shadow-xs">
			<div class="card-body gap-4">
				<div class="space-y-1">
					<h2 class="card-title text-lg">Sign in to continue</h2>
					<p class="text-base-content/70 text-sm">
						The server is reachable. Pick an enabled auth source to start a
						session. Only sources returned by server meta are listed.
					</p>
				</div>
				<Show when={props.message}>
					{(message) => (
						<p class="rounded-box border border-base-300 bg-base-200/60 px-4 py-3 text-base-content/75 text-sm">
							{message()}
						</p>
					)}
				</Show>
				<Show
					fallback={
						<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
							No enabled auth source matches the server meta. Open Client
							Settings to enable a source returned by the server.
						</p>
					}
					when={props.sources.length > 0}
				>
					<div class="space-y-3">
						<For each={props.sources}>
							{(source, index) => (
								<div class="space-y-3">
									<div class="flex flex-wrap items-center justify-between gap-3">
										<div class="min-w-0">
											<p class="truncate font-medium">{source.displayName}</p>
											<p class="truncate text-base-content/60 text-xs">
												Source key: {source.source}
											</p>
										</div>
										<button
											class="btn btn-primary btn-sm"
											onClick={() => {
												props.onLogin(source.source);
											}}
											type="button"
										>
											<LogIn class="size-4" />
											Continue
										</button>
									</div>
									<Show when={index() < props.sources.length - 1}>
										<div class="divider my-0" />
									</Show>
								</div>
							)}
						</For>
					</div>
				</Show>
				<div class="pt-1 text-sm">
					<Link
						class="link link-hover text-base-content/70 hover:text-base-content"
						to="/client-settings"
					>
						Need more settings?
					</Link>
				</div>
			</div>
		</div>
	);
}

function AuthenticatedFallbackCard(props: {
	homeLabel: string;
	homePath: string;
	sessionName: string | null;
}) {
	return (
		<div class="card border border-base-300 bg-base-100 shadow-xs">
			<div class="card-body gap-4">
				<div class="space-y-1">
					<h2 class="card-title text-lg">Session ready</h2>
					<p class="text-base-content/70 text-sm">
						{props.sessionName
							? `Signed in as ${props.sessionName}. Continuing to the main workspace...`
							: "A session is authenticated. Continuing to the main workspace..."}
					</p>
				</div>
				<div class="card-actions">
					<Link class="btn btn-primary btn-sm" to={props.homePath}>
						{props.homeLabel}
						<ArrowRight class="size-4" />
					</Link>
				</div>
			</div>
		</div>
	);
}
