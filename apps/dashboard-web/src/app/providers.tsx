import {
	AppCore,
	type AppCoreDashboardClientFactory,
	type AppHostOptions,
	type AppServices,
	createAppContainer,
	type HttpService,
} from "@ethaxon/amagi-app-core";
import {
	AmagiAuthHost,
	createAmagiAuthClientEntry,
	createAmagiAuthEnvironment,
	createAmagiAuthRoutePaths,
	createStorageAreaRecordStore,
} from "@ethaxon/amagi-app-core/infra/auth";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";

import { createDashboardApiClient } from "../api";
import { createDashboardStorageService } from "../infra/storage/service";

function getDashboardPersistentStorage() {
	if (typeof globalThis.localStorage?.getItem !== "function") {
		return undefined;
	}

	return globalThis.localStorage;
}

function getDashboardSessionStorage() {
	if (typeof globalThis.sessionStorage?.getItem !== "function") {
		return undefined;
	}

	return globalThis.sessionStorage;
}

function createDashboardAuthEntry(
	options: Parameters<AppHostOptions["createAuthEntry"]>[0],
) {
	const defaultPostAuthRedirectUri =
		typeof globalThis.location?.origin === "string"
			? new URL(
					createAmagiAuthRoutePaths({ oidcSource: options.source })
						.callbackPath,
					globalThis.location.origin,
				).toString()
			: undefined;

	return createAmagiAuthClientEntry({
		baseUrl: options.settings.apiBaseUrl,
		host: AmagiAuthHost.Dashboard,
		oidcSource: options.source,
		httpService: options.httpService,
		defaultPostAuthRedirectUri,
		environment: createAmagiAuthEnvironment({
			persistentStorage: createStorageAreaRecordStore({
				storageArea: options.storageService.local,
				prefix: `amagi.dashboard.auth.${options.source}.`,
			}),
			sessionStorage: createStorageAreaRecordStore({
				storageArea: options.storageService.session,
				prefix: `amagi.dashboard.auth.${options.source}.`,
			}),
		}),
	});
}

function createDashboardClientFactory(
	httpService: HttpService,
): AppCoreDashboardClientFactory {
	return (options) => {
		const { apiBaseUrl, authorizationHeader, selectedAuthSource } = options;
		if (!selectedAuthSource || !authorizationHeader) {
			return null;
		}
		return createDashboardApiClient({
			connection: {
				apiBaseUrl,
				oidcSource: selectedAuthSource,
			},
			httpService,
		});
	};
}

export function createDashboardContainer() {
	const storageOptions = {
		persistentStorage: getDashboardPersistentStorage(),
		sessionStorage: getDashboardSessionStorage(),
	};
	const storageService = createDashboardStorageService(storageOptions);
	return createAppContainer({
		storageService,
		createAuthEntry: createDashboardAuthEntry,
		createDashboardClient: createDashboardClientFactory,
		manualSync: null,
	});
}

export function DashboardApp(props: { services: AppServices }) {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: {
				refetchOnWindowFocus: false,
				staleTime: 15_000,
			},
		},
	});
	return (
		<QueryClientProvider client={queryClient}>
			<AppCore services={props.services} />
		</QueryClientProvider>
	);
}

export function DashboardBootstrapNotice(props: {
	message: string;
	title: string;
}) {
	return (
		<div class="min-h-dvh bg-base-200 px-6 py-4 text-base-content">
			<div class="card mx-auto max-w-4xl border border-error/40 bg-error/10 shadow-sm">
				<div class="card-body gap-2 p-4">
					<p class="text-base-content/70 text-xs uppercase tracking-[0.3em]">
						Amagi Dashboard
					</p>
					<h1 class="font-semibold text-base">{props.title}</h1>
					<p class="text-base-content/80 text-sm">{props.message}</p>
				</div>
			</div>
		</div>
	);
}
