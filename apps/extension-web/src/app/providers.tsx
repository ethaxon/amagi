import {
	APP_CORE_DASHBOARD_CLIENT_FACTORY,
	APP_CORE_MANUAL_SYNC_CLIENT,
	AppCore,
	AppCoreAuthenticatedHomePath,
	type AppCoreHostConfig,
	type AppCoreManualSyncClient,
	createAppCoreInjector,
} from "@ethaxon/amagi-app-core";
import {
	AmagiAuthHost,
	type ClientRuntime,
	type ClientRuntimeAuthClientHandle,
	createClientRuntime,
} from "@ethaxon/amagi-auth-client";
import {
	createAmagiAuthClient,
	createBrowserStorageRecordStore,
} from "@ethaxon/amagi-auth-client/webext";
import type { BrowserLike } from "@ethaxon/amagi-webext";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import type { Provider as InjectionProvider } from "injection-js";
import { useEffect, useMemo, useState } from "react";
import { browser } from "wxt/browser";
import { ExtensionMessageType } from "../extension/messaging";
import {
	loadBrowserExtensionConfig,
	manualSyncResultToViewState,
	requestExtensionStatus,
	requestManualSync,
	saveBrowserExtensionConfig,
} from "../extension/runtime";
import type { ExtensionConfig } from "../extension/state";
import { extensionDashboardClientFactory } from "./dashboard-client";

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

export function createExtensionManualSyncClient(
	browserApi: BrowserLike = browser,
): AppCoreManualSyncClient {
	return {
		readState: () => requestExtensionStatus(browserApi),
		runPreview: () =>
			requestManualSync(browserApi, {
				type: ExtensionMessageType.Preview,
			}).then(manualSyncResultToViewState),
		runApply: () =>
			requestManualSync(browserApi, {
				type: ExtensionMessageType.Apply,
			}).then(manualSyncResultToViewState),
	};
}

const extensionManualSyncClient = createExtensionManualSyncClient();

function getExtensionAuthStorageArea() {
	const storageArea = browser.storage?.local;
	if (!storageArea) {
		throw new Error("browser storage API is unavailable");
	}

	return {
		get: storageArea.get.bind(storageArea),
		set: storageArea.set.bind(storageArea),
		remove:
			typeof (storageArea as { remove?: unknown }).remove === "function"
				? (
						storageArea as unknown as {
							remove: (keys: string | string[]) => Promise<void>;
						}
					).remove.bind(storageArea)
				: async () => {},
	};
}

function createExtensionRuntimeHandle(options: {
	settings: ExtensionConfig;
	source: string;
}): ClientRuntimeAuthClientHandle {
	const storageArea = getExtensionAuthStorageArea();
	const optionsPageUrl = browser.runtime?.getURL?.("/options.html");

	return {
		source: options.source,
		client: createAmagiAuthClient({
			baseUrl: options.settings.apiBaseUrl,
			oidcSource: options.source,
			host: AmagiAuthHost.Extension,
			defaultPostAuthRedirectUri: optionsPageUrl,
			persistentStore: createBrowserStorageRecordStore({
				storageArea,
				prefix: `amagi.extension.auth.${options.source}.persistent.`,
			}),
			sessionStore: createBrowserStorageRecordStore({
				storageArea,
				prefix: `amagi.extension.auth.${options.source}.session.`,
			}),
		}),
	};
}

function createExtensionClientRuntime(initialSettings: ExtensionConfig) {
	let currentSettings = initialSettings;

	return createClientRuntime({
		initialSettings,
		createAuthClient(source) {
			return createExtensionRuntimeHandle({
				settings: currentSettings,
				source,
			});
		},
		persistSettings(settings) {
			currentSettings = settings;
			return saveBrowserExtensionConfig(browser, settings);
		},
	});
}

function createExtensionInjector(
	runtime: ClientRuntime,
	surface: ExtensionSurface,
) {
	const providers: InjectionProvider[] = [
		{
			provide: APP_CORE_DASHBOARD_CLIENT_FACTORY,
			useValue: extensionDashboardClientFactory,
		},
		{
			provide: APP_CORE_MANUAL_SYNC_CLIENT,
			useValue: extensionManualSyncClient,
		},
	];

	return createAppCoreInjector({
		clientRuntime: runtime,
		hostConfig: extensionHostConfigBySurface[surface],
		providers,
	});
}

export function ExtensionApp({ surface }: { surface: ExtensionSurface }) {
	const [queryClient] = useState(
		() =>
			new QueryClient({
				defaultOptions: {
					queries: {
						refetchOnWindowFocus: false,
						staleTime: 10_000,
					},
				},
			}),
	);
	const [history] = useState(() =>
		createMemoryHistory({
			initialEntries: [extensionInitialPathBySurface[surface]],
		}),
	);
	const [runtime, setRuntime] = useState<ClientRuntime | null>(null);
	const [bootstrapError, setBootstrapError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		let nextRuntime: ClientRuntime | null = null;

		void loadBrowserExtensionConfig(browser)
			.then((settings) => {
				if (cancelled) {
					return;
				}
				setBootstrapError(null);
				nextRuntime = createExtensionClientRuntime(settings);
				setRuntime(nextRuntime);
			})
			.catch((error: unknown) => {
				if (cancelled) {
					return;
				}
				setRuntime(null);
				setBootstrapError(
					error instanceof Error ? error.message : String(error),
				);
			});

		return () => {
			cancelled = true;
			nextRuntime?.dispose();
		};
	}, []);

	const injector = useMemo(
		() => (runtime ? createExtensionInjector(runtime, surface) : null),
		[runtime, surface],
	);

	if (bootstrapError) {
		return (
			<ExtensionBootstrapState
				message={bootstrapError}
				title="Extension bootstrap failed"
			/>
		);
	}

	if (!injector) {
		return (
			<ExtensionBootstrapState
				message="Loading client settings from browser storage..."
				title="Loading extension shell"
			/>
		);
	}

	return (
		<QueryClientProvider client={queryClient}>
			<AppCore history={history} injector={injector} />
		</QueryClientProvider>
	);
}

function ExtensionBootstrapState({
	message,
	title,
}: {
	message: string;
	title: string;
}) {
	return (
		<div className="flex min-h-dvh min-w-[var(--app-shell-min-width)] items-center justify-center bg-background px-6 py-10 text-foreground">
			<div className="w-full max-w-md space-y-3 rounded-2xl border border-border/70 bg-card p-6 shadow-sm">
				<p className="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Amagi Extension
				</p>
				<h1 className="font-heading text-2xl tracking-tight">{title}</h1>
				<p className="text-muted-foreground text-sm">{message}</p>
			</div>
		</div>
	);
}
