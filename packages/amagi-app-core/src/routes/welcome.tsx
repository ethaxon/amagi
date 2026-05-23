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
	useAppCoreAuthService,
	useAppCoreIsAuthenticated,
	useAppCoreSelectedAuthSession,
} from "@ethaxon/amagi-app-core/infra/auth";
import { useAppCoreEndpointSnapshot } from "@ethaxon/amagi-app-core/infra/endpoints";
import { useAppCoreSettings } from "@ethaxon/amagi-app-core/infra/settings";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, LogIn, Settings2 } from "lucide-react";
import { useEffect } from "react";
import {
	type ClientSettingsV1,
	ConnectionStatus,
} from "../infra/auth/client-meta";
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
	const navigate = useNavigate({ from: "/welcome" });
	const settings = useAppCoreSettings();
	const endpointSnapshot = useAppCoreEndpointSnapshot();
	const authenticated = useAppCoreIsAuthenticated();
	const selectedSession = useAppCoreSelectedAuthSession();

	useEffect(() => {
		if (!authenticated) {
			return;
		}

		void navigate({
			to: hostConfig.authenticatedHomePath,
			replace: true,
		});
	}, [authenticated, hostConfig.authenticatedHomePath, navigate]);

	const state = resolveWelcomeState({
		authenticated,
		settings,
		connectionStatus: endpointSnapshot.connectionStatus,
	});
	const loginSources = (endpointSnapshot.meta?.oidcSources ?? []).filter(
		(source) => settings.enabledAuthSources.includes(source.source),
	);

	return (
		<div className="space-y-6">
			<header className="space-y-2">
				<p className="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Welcome
				</p>
				<h1 className="font-heading text-2xl tracking-tight sm:text-3xl">
					Get this client ready
				</h1>
				<p className="max-w-2xl text-muted-foreground text-sm">
					This page shows only public state. Protected workspaces appear once
					the client is configured, the server is reachable, and a session is
					authenticated.
				</p>
			</header>
			<div className="flex flex-wrap items-center gap-2">
				<Badge
					variant={connectionStatusTone(endpointSnapshot.connectionStatus)}
				>
					{connectionStatusLabel(endpointSnapshot.connectionStatus)}
				</Badge>
				<Badge
					variant={
						state === "needs-configuration"
							? "outline"
							: state === "needs-login"
								? "secondary"
								: "default"
					}
				>
					{state === "needs-configuration"
						? "Needs configuration"
						: state === "needs-login"
							? "Sign-in required"
							: "Authenticated"}
				</Badge>
			</div>
			{state === "needs-configuration" ? (
				<NeedsConfigurationCard message={endpointSnapshot.connectionMessage} />
			) : null}
			{state === "needs-login" ? (
				<NeedsLoginCard
					message={endpointSnapshot.connectionMessage}
					sources={loginSources}
					onLogin={(source) => {
						void authService.login(source);
					}}
				/>
			) : null}
			{state === "authenticated" ? (
				<AuthenticatedFallbackCard
					homeLabel={hostConfig.authenticatedHomeLabel}
					homePath={hostConfig.authenticatedHomePath}
					sessionName={selectedSession?.displayName ?? null}
				/>
			) : null}
		</div>
	);
}

function NeedsConfigurationCard({ message }: { message: string | null }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>Configure the client</CardTitle>
				<CardDescription>
					Open Client Settings to set the API endpoint and check the connection.
					Sign-in only becomes available once the server is reachable.
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
					{message ??
						"No server meta has been loaded yet. The API endpoint may be unset or unreachable."}
				</p>
				<Button asChild>
					<Link to="/client-settings">
						<Settings2 className="size-4" />
						Open client settings
					</Link>
				</Button>
			</CardContent>
		</Card>
	);
}

function NeedsLoginCard({
	message,
	sources,
	onLogin,
}: {
	message: string | null;
	sources: { source: string; displayName: string }[];
	onLogin: (source: string) => void;
}) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>Sign in to continue</CardTitle>
				<CardDescription>
					The server is reachable. Pick an enabled auth source to start a
					session. Only sources returned by server meta are listed.
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{message ? (
					<p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
						{message}
					</p>
				) : null}
				{sources.length > 0 ? (
					<div className="space-y-3">
						{sources.map((source, index) => (
							<div className="space-y-3" key={source.source}>
								<div className="flex flex-wrap items-center justify-between gap-3">
									<div className="min-w-0">
										<p className="truncate font-medium">{source.displayName}</p>
										<p className="truncate text-muted-foreground text-xs">
											Source key: {source.source}
										</p>
									</div>
									<Button
										onClick={() => {
											onLogin(source.source);
										}}
										size="sm"
									>
										<LogIn className="size-4" />
										Continue
									</Button>
								</div>
								{index < sources.length - 1 ? <Separator /> : null}
							</div>
						))}
					</div>
				) : (
					<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
						No enabled auth source matches the server meta. Open Client Settings
						to enable a source returned by the server.
					</p>
				)}
				<div className="pt-1 text-sm">
					<Link
						className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
						to="/client-settings"
					>
						Need more settings?
					</Link>
				</div>
			</CardContent>
		</Card>
	);
}

function AuthenticatedFallbackCard({
	homeLabel,
	homePath,
	sessionName,
}: {
	homeLabel: string;
	homePath: string;
	sessionName: string | null;
}) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>Session ready</CardTitle>
				<CardDescription>
					{sessionName
						? `Signed in as ${sessionName}. Continuing to the main workspace...`
						: "A session is authenticated. Continuing to the main workspace..."}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Button asChild>
					<Link to={homePath}>
						{homeLabel}
						<ArrowRight className="size-4" />
					</Link>
				</Button>
			</CardContent>
		</Card>
	);
}
