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
import { redirectAuthenticatedUsers } from "@ethaxon/amagi-app-core/infra/auth/guards";
import { useAppCoreHostConfig } from "@ethaxon/amagi-app-core/infra/host";
import {
	availableRuntimeSources,
	isClientRuntimeAuthenticated,
	isClientRuntimeConfigured,
	useAppCoreClientRuntime,
	useAppCoreClientRuntimeSnapshot,
} from "@ethaxon/amagi-app-core/infra/runtime";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { ArrowRight, LogIn, Settings2 } from "lucide-react";

export const Route = createFileRoute("/welcome")({
	async beforeLoad({ context }) {
		const redirectTo = await redirectAuthenticatedUsers(context.injector);
		if (redirectTo) {
			throw redirect({ to: redirectTo });
		}
	},
	component: WelcomeRouteComponent,
});

function WelcomeRouteComponent() {
	const hostConfig = useAppCoreHostConfig();
	const runtime = useAppCoreClientRuntime();
	const snapshot = useAppCoreClientRuntimeSnapshot();
	const configured = isClientRuntimeConfigured(snapshot);
	const authenticated = isClientRuntimeAuthenticated(snapshot);
	const availableSources = availableRuntimeSources(snapshot).filter((source) =>
		snapshot.settings.enabledAuthSources.includes(source.source),
	);

	return (
		<div className="space-y-6">
			<div className="space-y-2">
				<p className="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Welcome
				</p>
				<h1 className="font-heading text-3xl tracking-tight">
					Get this client ready
				</h1>
				<p className="max-w-2xl text-muted-foreground">
					The shared app core now decides what the user can see before sign-in.
					If the client is not configured or no session is active, protected
					dashboard routes stay hidden and route guards send the user back here.
				</p>
			</div>
			<div className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(20rem,0.8fr)]">
				<Card>
					<CardHeader>
						<CardTitle>Client readiness</CardTitle>
						<CardDescription>
							Configure the API base URL, refresh server meta, then sign in with
							an enabled source.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-4">
						<div className="flex flex-wrap items-center gap-2">
							<Badge variant={configured ? "default" : "outline"}>
								{configured ? "Configured" : "Needs configuration"}
							</Badge>
							<Badge variant={authenticated ? "default" : "secondary"}>
								{authenticated ? "Authenticated" : "Sign-in required"}
							</Badge>
						</div>
						<p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
							{snapshot.connectionMessage ??
								"No server meta has been loaded yet. Open Client Settings to check the connection."}
						</p>
						<div className="flex flex-wrap gap-3">
							<Button asChild>
								<Link to="/client-settings">
									<Settings2 className="size-4" />
									Open client settings
								</Link>
							</Button>
							{authenticated ? (
								<Button asChild variant="outline">
									<Link to={hostConfig.authenticatedHomePath}>
										{hostConfig.authenticatedHomeLabel}
										<ArrowRight className="size-4" />
									</Link>
								</Button>
							) : null}
						</div>
					</CardContent>
				</Card>
				<Card>
					<CardHeader>
						<CardTitle>Sign in</CardTitle>
						<CardDescription>
							Only enabled sources returned by the client runtime appear here.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-3">
						{availableSources.length > 0 ? (
							availableSources.map((source, index) => (
								<div className="space-y-3" key={source.source}>
									<div className="flex flex-wrap items-center justify-between gap-3">
										<div>
											<p className="font-medium">{source.displayName}</p>
											<p className="text-sm text-muted-foreground">
												Source key: {source.source}
											</p>
										</div>
										<Button
											onClick={() => {
												void runtime.login(source.source);
											}}
										>
											<LogIn className="size-4" />
											Continue
										</Button>
									</div>
									{index < availableSources.length - 1 ? <Separator /> : null}
								</div>
							))
						) : (
							<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
								No enabled auth source is available yet. Save client settings
								and refresh server meta first.
							</p>
						)}
					</CardContent>
				</Card>
			</div>
		</div>
	);
}
