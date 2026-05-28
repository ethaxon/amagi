import { createFileRoute } from "@tanstack/react-router";
import { ClientSettingsRouteComponent } from "./-client-settings-route";

export const Route = createFileRoute("/client-settings/")({
	component: ClientSettingsRouteComponent,
});

export { ClientSettingsRouteComponent } from "./-client-settings-route";
