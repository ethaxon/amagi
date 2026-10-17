import {
	AppCore,
	AppCoreAuthenticatedHomePath,
	type AppCoreHostConfig,
	type AppHostOptions,
	type AppServices,
	createAppContainer,
} from "@ethaxon/amagi-app-core";
import {
	AmagiAuthHost,
	createAmagiAuthClientEntry,
	createAmagiAuthEnvironment,
	createStorageAreaRecordStore,
} from "@ethaxon/amagi-app-core/infra/auth";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createMemoryHistory } from "@tanstack/solid-router";
import { browser } from "wxt/browser";
import { createExtensionStorageService } from "../infra/storage/service";
import { createExtensionDashboardClientFactory } from "./dashboard-client";
import { createExtensionManualSyncClient } from "./manual-sync-client";

export type ExtensionSurface = "popup" | "options" | "sidepanel";

const extensionInitialPathBySurface: Record<ExtensionSurface, string> = {
	popup: "/sync",
	options: "/client-settings",
	sidepanel: "/sync",
};

const extensionHostConfigBySurface: Record<
	ExtensionSurface,
	AppCoreHostConfig
> = {
	popup: {
		shellEyebrow: "Amagi Extension Popup",
		shellTitle: "Sync and cloud bookmarks",
		shellDescription:
			"The popup now mounts the shared app core shell. Host glue stays limited to auth persistence, dashboard data access, and manual sync actions.",
		authenticatedHomePath: AppCoreAuthenticatedHomePath.Sync,
		authenticatedHomeLabel: "Open sync",
	},
	options: {
		shellEyebrow: "Amagi Extension Options",
		shellTitle: "Extension workspace",
		shellDescription:
			"Options now reuse the same shared app core shell as dashboard. Extension-specific host glue only binds storage, auth, and browser sync actions.",
		authenticatedHomePath: AppCoreAuthenticatedHomePath.ClientSettings,
		authenticatedHomeLabel: "Open client settings",
	},
	sidepanel: {
		shellEyebrow: "Amagi Extension Side Panel",
		shellTitle: "Extension workspace",
		shellDescription:
			"The side panel now mounts the shared app core shell instead of a separate extension-only router and provider stack.",
		authenticatedHomePath: AppCoreAuthenticatedHomePath.Sync,
		authenticatedHomeLabel: "Open sync",
	},
};

const extensionManualSyncClient = createExtensionManualSyncClient(browser);

function createExtensionAuthEntry(
	options: Parameters<AppHostOptions["createAuthEntry"]>[0],
) {
	const optionsPageUrl = browser.runtime?.getURL?.("/options.html");

	return createAmagiAuthClientEntry({
		baseUrl: options.settings.apiBaseUrl,
		oidcSource: options.source,
		host: AmagiAuthHost.Extension,
		httpService: options.httpService,
		defaultPostAuthRedirectUri: optionsPageUrl,
		environment: createAmagiAuthEnvironment({
			persistentStorage: createStorageAreaRecordStore({
				storageArea: options.storageService.local,
				prefix: "amagi.extension.auth.",
			}),
			sessionStorage: createStorageAreaRecordStore({
				storageArea: options.storageService.session,
				prefix: "amagi.extension.auth.",
			}),
		}),
	});
}

export function createExtensionContainer(surface: ExtensionSurface) {
	const storageService = createExtensionStorageService(browser);
	return createAppContainer({
		storageService,
		createAuthEntry: createExtensionAuthEntry,
		createDashboardClient: createExtensionDashboardClientFactory,
		manualSync: extensionManualSyncClient,
		hostConfig: extensionHostConfigBySurface[surface],
	});
}

export function ExtensionApp(props: {
	surface: ExtensionSurface;
	services: AppServices;
}) {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: {
				refetchOnWindowFocus: false,
				staleTime: 10_000,
			},
		},
	});
	const history = createMemoryHistory({
		initialEntries: [extensionInitialPathBySurface[props.surface]],
	});
	return (
		<QueryClientProvider client={queryClient}>
			<AppCore history={history} services={props.services} />
		</QueryClientProvider>
	);
}

export function ExtensionBootstrapNotice(props: {
	message: string;
	title: string;
}) {
	return (
		<div class="bg-base-100 px-4 py-3 text-base-content">
			<div class="card mx-auto w-full max-w-4xl border border-error/40 bg-error/10 shadow-sm">
				<div class="card-body gap-2 p-4">
					<p class="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
						Amagi Extension
					</p>
					<h1 class="font-heading font-semibold text-base tracking-tight">
						{props.title}
					</h1>
					<p class="text-base-content/75 text-sm">{props.message}</p>
				</div>
			</div>
		</div>
	);
}
