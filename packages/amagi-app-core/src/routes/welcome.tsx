import { createFileRoute } from "@tanstack/solid-router";
import { WelcomeRouteComponent } from "./-welcome-route";

export const Route = createFileRoute("/welcome")({
	component: WelcomeRouteComponent,
});
