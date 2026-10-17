import type { JSX } from "@solidjs/web";
import { createContext, useContext } from "solid-js";
import type { AppServices } from "./layers";

const ServicesContext = createContext<AppServices | null>(null);

export function AppServicesProvider(props: {
	services: AppServices;
	children?: JSX.Element;
}) {
	return (
		<ServicesContext value={props.services}>{props.children}</ServicesContext>
	);
}

export function useAppServices(): AppServices {
	const services = useContext(ServicesContext);
	if (!services) {
		throw new Error("App services are not available in Solid context.");
	}
	return services;
}
