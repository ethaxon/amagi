import {
	APP_CORE_DASHBOARD_CLIENT_FACTORY,
	AppCore,
	type AppCoreDashboardClientFactory,
	createAppCoreInjector,
} from "@ethaxon/amagi-app-core";
import {
	AmagiAuthHost,
	type ClientRuntimeAuthClientHandle,
	createAmagiAuthRoutePaths,
	createClientRuntime,
} from "@ethaxon/amagi-auth-client";
import { createAmagiAuthClient } from "@ethaxon/amagi-auth-client/web";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Provider as InjectionProvider } from "injection-js";
import { useEffect, useState } from "react";

import { createDashboardApiClient } from "../api";
import {
	type DashboardClientSettings,
	loadDashboardClientSettings,
	type StorageLike,
	saveDashboardClientSettings,
} from "../state";

function getDashboardStorage(): StorageLike | undefined {
	if (typeof globalThis.localStorage?.getItem !== "function") {
		return undefined;
	}

	return globalThis.localStorage;
}

function createDashboardRuntimeHandle(options: {
	settings: DashboardClientSettings;
	source: string;
}): ClientRuntimeAuthClientHandle {
	const defaultPostAuthRedirectUri =
		typeof globalThis.location?.origin === "string"
			? new URL(
					createAmagiAuthRoutePaths({ oidcSource: options.source })
						.callbackPath,
					globalThis.location.origin,
				).toString()
			: undefined;

	return {
		source: options.source,
		client: createAmagiAuthClient({
			baseUrl: options.settings.apiBaseUrl,
			host: AmagiAuthHost.Dashboard,
			oidcSource: options.source,
			defaultPostAuthRedirectUri,
		}),
	};
}

function createDashboardClientRuntime(storage: StorageLike | undefined) {
	let currentSettings = loadDashboardClientSettings(storage);

	return createClientRuntime({
		initialSettings: currentSettings,
		createAuthClient(source) {
			return createDashboardRuntimeHandle({
				settings: currentSettings,
				source,
			});
		},
		persistSettings(settings) {
			currentSettings = settings;
			saveDashboardClientSettings(storage, settings);
		},
	});
}

const dashboardClientFactory: AppCoreDashboardClientFactory = (options) => {
	const { apiBaseUrl, authorizationHeader, selectedAuthSource } = options;
	if (!selectedAuthSource) {
		return null;
	}
	return createDashboardApiClient({
		connection: {
			apiBaseUrl,
			oidcSource: selectedAuthSource,
		},
		authorizationHeader,
	});
};

function createDashboardInjector(
	runtime: ReturnType<typeof createDashboardClientRuntime>,
) {
	const providers: InjectionProvider[] = [
		{
			provide: APP_CORE_DASHBOARD_CLIENT_FACTORY,
			useValue: dashboardClientFactory,
		},
	];

	return createAppCoreInjector({
		clientRuntime: runtime,
		providers,
	});
}

export function DashboardApp() {
	const [queryClient] = useState(
		() =>
			new QueryClient({
				defaultOptions: {
					queries: {
						refetchOnWindowFocus: false,
						staleTime: 15_000,
					},
				},
			}),
	);
	const [runtime] = useState(() =>
		createDashboardClientRuntime(getDashboardStorage()),
	);
	const [injector] = useState(() => createDashboardInjector(runtime));

	useEffect(() => {
		return () => {
			runtime.dispose();
		};
	}, [runtime]);

	return (
		<QueryClientProvider client={queryClient}>
			<AppCore injector={injector} />
		</QueryClientProvider>
	);
}
