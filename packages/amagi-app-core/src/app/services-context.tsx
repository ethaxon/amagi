import type { JSX } from "@solidjs/web";
import { type Accessor, createContext, createMemo, useContext } from "solid-js";
import type { AppCoreApi } from "../api-client/contract";
import { I18nProvider } from "../i18n";
import { useObservable } from "../rxjs/use-observable";
import type { ConnectionSnapshot } from "../server-connection/snapshot";
import type { ClientSettings } from "../settings/client-settings";
import type { AppServices } from "./layers";

type AppUiServices = AppServices & {
	currentSettings: Accessor<ClientSettings>;
	connectionSnapshot: Accessor<ConnectionSnapshot>;
	isAuthenticated: Accessor<boolean>;
	apiBaseUrl: Accessor<string>;
	selectedAuthSource: Accessor<string | null>;
	apiClient: Accessor<AppCoreApi | null>;
};

const ServicesContext = createContext<AppUiServices | null>(null);

export function AppServicesProvider(props: {
	services: AppServices;
	children?: JSX.Element;
}) {
	const settings = useObservable(() => props.services.settings.settings$);
	const connectionSnapshot = useObservable(
		() => props.services.serverConnection.snapshot$,
	);
	const isAuthenticated = useObservable(
		() => props.services.auth.isAuthenticated$,
	);
	const apiBaseUrl = createMemo(() => settings().apiBaseUrl);
	const selectedAuthSource = createMemo(() => settings().selectedAuthSource);
	const authorization = useObservable(
		() => props.services.auth.usableAuthorizationHeader$,
	);
	const hasAuthorization = createMemo(() => Boolean(authorization()));
	const apiClient = createMemo(() =>
		props.services.createApiClient({
			apiBaseUrl: apiBaseUrl(),
			selectedAuthSource: selectedAuthSource(),
			hasAuthorization: hasAuthorization(),
		}),
	);

	return (
		<ServicesContext
			value={{
				...props.services,
				currentSettings: settings,
				connectionSnapshot,
				isAuthenticated,
				apiBaseUrl,
				selectedAuthSource,
				apiClient,
			}}
		>
			<I18nProvider
				languages={props.services.hostConfig.presentation.languages}
				locale={settings().locale}
			>
				{props.children}
			</I18nProvider>
		</ServicesContext>
	);
}

export function useAppServices(): AppUiServices {
	const services = useContext(ServicesContext);
	if (!services) {
		throw new Error("App services are not available in Solid context.");
	}
	return services;
}
