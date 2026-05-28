import {
	APP_CORE_DASHBOARD_CLIENT_FACTORY,
	APP_CORE_HTTP_SERVICE,
	APP_CORE_MANUAL_SYNC_CLIENT,
	AppCore,
	AppCoreAuthenticatedHomePath,
	type AppCoreHostConfig,
	type AppCoreManualSyncClient,
	createAppCoreHostProviders,
	createAppCoreInjector,
	type HttpService,
	provideAuth,
	provideDefaultAuthHttpInterceptor,
	provideEndpoints,
	provideFetchHttpService,
	provideSettings,
	provideStorageService,
} from "@ethaxon/amagi-app-core";
import { runAppInitializers } from "@ethaxon/amagi-app-core/infra/app";
import {
	AmagiAuthHost,
	createStorageAreaRecordStore,
} from "@ethaxon/amagi-app-core/infra/auth";
import { AmagiAuthClient } from "@ethaxon/amagi-app-core/infra/auth/client";
import type { BrowserLike } from "@ethaxon/amagi-app-core/infra/webext";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { type Provider as InjectionProvider, Injector } from "injection-js";
import { useEffect, useMemo, useRef, useState } from "react";
import { browser } from "wxt/browser";
import { ExtensionMessageType } from "../extension/messaging";
import {
	manualSyncResultToViewState,
	requestExtensionStatus,
	requestManualSync,
} from "../extension/runtime";
import type { ExtensionConfig } from "../extension/state";
import { createExtensionStorageService } from "../infra/storage/service";
import { createExtensionDashboardClientFactory } from "./dashboard-client";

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

function createExtensionAuthClient(options: {
	settings: ExtensionConfig;
	source: string;
	storageService: ReturnType<typeof createExtensionStorageService>;
	endpointSnapshot$: ConstructorParameters<
		typeof AmagiAuthClient
	>[0]["endpointSnapshot$"];
}) {
	const optionsPageUrl = browser.runtime?.getURL?.("/options.html");

	return new AmagiAuthClient({
		baseUrl: options.settings.apiBaseUrl,
		oidcSource: options.source,
		endpointSnapshot$: options.endpointSnapshot$,
		host: AmagiAuthHost.Extension,
		defaultPostAuthRedirectUri: optionsPageUrl,
		persistentStore: createStorageAreaRecordStore({
			storageArea: options.storageService.local,
			prefix: `amagi.extension.auth.${options.source}.`,
		}),
		sessionStore: createStorageAreaRecordStore({
			storageArea: options.storageService.session,
			prefix: `amagi.extension.auth.${options.source}.`,
		}),
	});
}

function createExtensionInjector(surface: ExtensionSurface) {
	const storageService = createExtensionStorageService(browser);
	const providers: InjectionProvider[] = [
		provideStorageService(storageService),
		provideDefaultAuthHttpInterceptor(),
		provideFetchHttpService(),
		...provideSettings(),
		...provideEndpoints(),
		...provideAuth(),
		{
			provide: APP_CORE_DASHBOARD_CLIENT_FACTORY,
			useFactory: (injector: Injector) =>
				createExtensionDashboardClientFactory(
					injector.get(APP_CORE_HTTP_SERVICE) as HttpService,
				),
			deps: [Injector],
		},
		{
			provide: APP_CORE_MANUAL_SYNC_CLIENT,
			useValue: extensionManualSyncClient,
		},
	];

	const injector = createAppCoreInjector({
		hostProviders: createAppCoreHostProviders({
			createAuthClient: ({ settings, source, endpointSnapshot$ }) =>
				createExtensionAuthClient({
					settings: settings as ExtensionConfig,
					source,
					storageService,
					endpointSnapshot$,
				}),
		}),
		hostConfig: extensionHostConfigBySurface[surface],
		providers,
	});
	return injector;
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
	const [bootstrapError, setBootstrapError] = useState<string | null>(null);
	const injector = useMemo(() => createExtensionInjector(surface), [surface]);
	const initializedInjectorRef = useRef<typeof injector | null>(null);

	useEffect(() => {
		if (initializedInjectorRef.current === injector) {
			return;
		}

		initializedInjectorRef.current = injector;
		let cancelled = false;
		setBootstrapError(null);

		void runAppInitializers(injector).catch((error: unknown) => {
			if (!cancelled) {
				setBootstrapError(
					error instanceof Error ? error.message : String(error),
				);
			}
		});

		return () => {
			cancelled = true;
		};
	}, [injector]);

	return (
		<QueryClientProvider client={queryClient}>
			{bootstrapError ? (
				<ExtensionBootstrapNotice
					message={bootstrapError}
					title="Extension bootstrap failed"
				/>
			) : null}
			<AppCore history={history} injector={injector} />
		</QueryClientProvider>
	);
}

function ExtensionBootstrapNotice({
	message,
	title,
}: {
	message: string;
	title: string;
}) {
	return (
		<div className="bg-background px-4 py-3 text-foreground">
			<div className="mx-auto w-full max-w-4xl space-y-2 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 shadow-sm">
				<p className="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Amagi Extension
				</p>
				<h1 className="font-heading text-base tracking-tight">{title}</h1>
				<p className="text-muted-foreground text-sm">{message}</p>
			</div>
		</div>
	);
}
