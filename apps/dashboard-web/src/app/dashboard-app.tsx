import { AppCore } from "@ethaxon/amagi-app-core";
import {
	AppCoreAuthenticatedHomePath,
	type AppServices,
	AuthEntryFactory,
	createAppContainer,
	createPresentationForWeb,
	HostConfig,
	httpLayer,
	InstallationLoader,
	LocalBookmarkSync,
	PublicHttp,
	SettingsInitializer,
	Storage,
	WebAuthn,
} from "@ethaxon/amagi-app-core/app";
import {
	createAmagiAuthClientEntry,
	createAmagiAuthEnvironmentForWeb,
	createAmagiAuthRoutePaths,
	createStorageAreaRecordStore,
	createWebAuthnClientForWeb,
} from "@ethaxon/amagi-app-core/auth";
import { BootScreen } from "@ethaxon/amagi-app-core/boot-screen";
import { createCryptoServiceForStd } from "@ethaxon/amagi-app-core/crypto";
import { fetchForWeb } from "@ethaxon/amagi-app-core/http";
import {
	ClientApp,
	loadInstallationForWeb,
} from "@ethaxon/amagi-app-core/installation";
import {
	APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
	type ClientSettings,
	defaultClientSettings,
} from "@ethaxon/amagi-app-core/settings";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createBrowserHistory } from "@tanstack/solid-router";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DashboardStorageLive } from "./storage";

const DashboardSettingsInitializerLive = Layer.effect(
	SettingsInitializer,
	Effect.gen(function* () {
		const storageService = yield* Storage;
		return async () =>
			(await storageService.local.getJson<ClientSettings>(
				APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
			)) ??
			defaultClientSettings(
				import.meta.env.PROD ? globalThis.location.origin : "",
			);
	}),
);

const DashboardAuthEntryFactoryLive = Layer.effect(
	AuthEntryFactory,
	Effect.gen(function* () {
		const loadInstallation = yield* InstallationLoader;
		const httpService = yield* PublicHttp;
		const storageService = yield* Storage;
		return {
			createEntry: ({ source, settings }) => {
				const defaultPostAuthRedirectUri =
					typeof globalThis.location?.origin === "string"
						? new URL(
								createAmagiAuthRoutePaths({ oidcSource: source }).callbackPath,
								globalThis.location.origin,
							).toString()
						: undefined;

				return createAmagiAuthClientEntry({
					baseUrl: settings.apiBaseUrl,
					loadInstallation,
					instanceStorage: storageService.local,
					clientApp: ClientApp.Dashboard,
					oidcSource: source,
					httpService,
					defaultPostAuthRedirectUri,
					environment: createAmagiAuthEnvironmentForWeb({
						persistentStorage: createStorageAreaRecordStore({
							storageArea: storageService.local,
							prefix: `amagi.dashboard.auth.${source}.`,
						}),
						sessionStorage: createStorageAreaRecordStore({
							storageArea: storageService.session,
							prefix: `amagi.dashboard.auth.${source}.`,
						}),
					}),
				});
			},
		};
	}),
);

const DashboardHostConfigLive = Layer.sync(HostConfig, () => {
	const hostCrypto = createCryptoServiceForStd();
	return {
		clientAppLabel: "settings.dashboardClient" as const,
		surfaceName: "Dashboard",
		crypto: hostCrypto,
		presentation: createPresentationForWeb({ crypto: hostCrypto }),
		openExternalUrl: (url: string) => {
			window.open(url, "_blank", "noopener,noreferrer");
		},
		clientApp: ClientApp.Dashboard,
		authenticatedHomePath: AppCoreAuthenticatedHomePath.Libraries,
		captureUrl: new URL("/capture", globalThis.location.origin).toString(),
	};
});

const DashboardHostLive = Layer.mergeAll(
	Layer.sync(WebAuthn, createWebAuthnClientForWeb),
	DashboardHostConfigLive,
	DashboardSettingsInitializerLive,
	DashboardAuthEntryFactoryLive,
	// The dashboard has no browser bookmarks to sync or transfer.
	Layer.succeed(LocalBookmarkSync, null),
).pipe(
	Layer.provideMerge(DashboardStorageLive),
	Layer.provideMerge(Layer.succeed(InstallationLoader, loadInstallationForWeb)),
	Layer.provideMerge(httpLayer(fetchForWeb)),
);

export function createDashboardContainer() {
	return createAppContainer(DashboardHostLive);
}

export function DashboardApp(props: { services: AppServices }) {
	const history = createBrowserHistory();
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
			<AppCore history={history} scrollRestoration services={props.services} />
		</QueryClientProvider>
	);
}

export function DashboardBootstrapNotice(props: {
	message: string;
	title: string;
}) {
	return <BootScreen failed message={props.message} title={props.title} />;
}
