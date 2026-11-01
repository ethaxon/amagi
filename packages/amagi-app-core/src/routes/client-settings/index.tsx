import { createFileRoute } from "@tanstack/solid-router";
import { ClientSettingsRouteComponent } from "./-client-settings-route";

export const Route = createFileRoute("/client-settings/")({
	staticData: { resume: true },
	component: ClientSettingsRouteComponent,
});
