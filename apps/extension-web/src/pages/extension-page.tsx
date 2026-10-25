import { AppCore } from "@ethaxon/amagi-app-core";
import {
	AppCoreAuthenticatedHomePath,
	type AppCoreHostConfig,
	type AppServices,
	AuthEntryFactory,
	createAppContainer,
	createPresentationForWeb,
	HostConfig,
	httpLayer,
	InstallationLoader,
	PublicHttp,
	Storage,
	WebAuthn,
} from "@ethaxon/amagi-app-core/app";
import {
	createAmagiAuthClientEntry,
	createAmagiAuthEnvironmentForWeb,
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
import type { StorageService } from "@ethaxon/amagi-app-core/storage";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createMemoryHistory } from "@tanstack/solid-router";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { hasPendingCapture } from "../capture/pending-capture";
import { ExtensionTabCaptureLive } from "../capture/tab-client";
import { ExtensionOriginPermissionLive } from "../permissions/origin";
import { ExtensionStorageLive } from "../storage/extension-storage";
import { ExtensionLocalBookmarkSyncLive } from "../sync/local-bookmark-client";
import { ExtensionScheduledSyncLive } from "../sync/scheduled-client";
import {
	ExtensionPageApi,
	ExtensionPageApiLive,
	type ExtensionPageApiTrait,
} from "./browser-api";

export type ExtensionSurface = "popup" | "options" | "sidepanel";

const extensionInitialPathBySurface: Record<ExtensionSurface, string> = {
	popup: "/sync",
	options: "/client-settings",
	sidepanel: "/sync",
};

function isSafeInternalRoute(route: string | null): route is string {
	return Boolean(route?.startsWith("/") && !route.startsWith("//"));
}

async function openExtensionAuthTab(
	browserApi: ExtensionPageApiTrait,
	url: string,
): Promise<void> {
	if (typeof browserApi.tabs?.create === "function") {
		await browserApi.tabs.create({ url });
		return;
	}
	if (typeof browserApi.windows?.create === "function") {
		await browserApi.windows.create({ url });
		return;
	}
	if (typeof globalThis.location?.assign === "function") {
		globalThis.location.assign(url);
		return;
	}
	throw new Error("browser tabs API is unavailable for launching auth");
}

async function openExtensionOptionsRoute(
	browserApi: ExtensionPageApiTrait,
	targetPath: string,
): Promise<void> {
	const optionsUrl = browserApi.runtime.getURL("/options.html");
	if (!optionsUrl) {
		throw new Error("extension options URL is unavailable");
	}
	const safeRoute = isSafeInternalRoute(targetPath) ? targetPath : "/";
	const url = new URL(optionsUrl);
	url.searchParams.set("route", safeRoute);
	await openExtensionAuthTab(browserApi, url.toString());
}

const extensionSurfaceConfig: Record<
	ExtensionSurface,
	Pick<AppCoreHostConfig, "surfaceName" | "authenticatedHomePath"> & {
		compact: boolean;
	}
> = {
	popup: {
		surfaceName: "Popup",
		authenticatedHomePath: AppCoreAuthenticatedHomePath.Sync,
		compact: true,
	},
	options: {
		surfaceName: "Options",
		authenticatedHomePath: AppCoreAuthenticatedHomePath.ClientSettings,
		compact: false,
	},
	sidepanel: {
		surfaceName: "Side panel",
		authenticatedHomePath: AppCoreAuthenticatedHomePath.Sync,
		compact: true,
	},
};

function ExtensionHostConfigLive(surface: ExtensionSurface) {
	return Layer.effect(
		HostConfig,
		Effect.gen(function* () {
			const browserApi = yield* ExtensionPageApi;
			const { compact, ...config } = extensionSurfaceConfig[surface];
			return {
				...config,
				presentation: createPresentationForWeb({
					crypto: createCryptoServiceForStd(),
				}),
				supportsExtensionRpMode: true,
				clientAppLabel: "settings.extensionClient",
				clientApp: ClientApp.Extension,
				openExternalUrl: (url) => openExtensionAuthTab(browserApi, url),
				...(compact
					? {
							openInFullPage: (targetPath) =>
								openExtensionOptionsRoute(browserApi, targetPath),
						}
					: {}),
			} satisfies AppCoreHostConfig;
		}),
	);
}

function ExtensionAuthEntryFactoryLive(surface: ExtensionSurface) {
	return Layer.effect(
		AuthEntryFactory,
		Effect.gen(function* () {
			const browserApi = yield* ExtensionPageApi;
			const loadInstallation = yield* InstallationLoader;
			const httpService = yield* PublicHttp;
			const storageService = yield* Storage;
			return {
				createEntry: ({ source, settings }) => {
					const optionsPageUrl = browserApi.runtime.getURL("/options.html");
					// Action popups, side panels, and embedded options frames cannot
					// navigate their own top-level document to an external HTTP(S) OIDC
					// page.
					const mustOpenInTab =
						surface !== "options" || globalThis.top !== globalThis.self;

					return createAmagiAuthClientEntry({
						baseUrl: settings.apiBaseUrl,
						oidcSource: source,
						loadInstallation,
						instanceStorage: storageService.local,
						clientApp: ClientApp.Extension,
						httpService,
						defaultPostAuthRedirectUri: optionsPageUrl,
						environment: createAmagiAuthEnvironmentForWeb({
							persistentStorage: createStorageAreaRecordStore({
								storageArea: storageService.local,
								prefix: "amagi.extension.auth.",
							}),
							sessionStorage: createStorageAreaRecordStore({
								storageArea: storageService.session,
								prefix: "amagi.extension.auth.",
							}),
							...(mustOpenInTab
								? {
										openExternalUrl: (url: string) =>
											openExtensionAuthTab(browserApi, url),
									}
								: {}),
						}),
					});
				},
			};
		}),
	);
}

export function createExtensionContainer(surface: ExtensionSurface) {
	return createAppContainer(
		Layer.mergeAll(
			Layer.sync(WebAuthn, createWebAuthnClientForWeb),
			ExtensionHostConfigLive(surface),
			ExtensionAuthEntryFactoryLive(surface),
			ExtensionLocalBookmarkSyncLive,
			ExtensionScheduledSyncLive,
			ExtensionTabCaptureLive,
			ExtensionOriginPermissionLive,
		).pipe(
			Layer.provideMerge(ExtensionStorageLive),
			Layer.provideMerge(
				Layer.succeed(InstallationLoader, loadInstallationForWeb),
			),
			Layer.provideMerge(httpLayer(fetchForWeb)),
			Layer.provide(ExtensionPageApiLive),
		),
	);
}

/**
 * Explicit `?route=` target for options, capture when opened from the context
 * menu, or each surface's default landing route.
 */
export async function resolveExtensionInitialPath(
	surface: ExtensionSurface,
	storageService: StorageService,
): Promise<string> {
	if (surface === "options") {
		const params = new URLSearchParams(globalThis.location.search);
		const requestedRoute = params.get("route");
		if (isSafeInternalRoute(requestedRoute)) {
			return requestedRoute;
		}
		if (params.has("capture")) {
			return "/capture";
		}
		return extensionInitialPathBySurface.options;
	}
	const capturing =
		surface === "popup" &&
		(await hasPendingCapture(storageService).catch(() => false));
	return capturing ? "/capture" : extensionInitialPathBySurface[surface];
}

export function ExtensionApp(props: {
	surface: ExtensionSurface;
	initialPath?: string;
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
		initialEntries: [
			props.initialPath ?? extensionInitialPathBySurface[props.surface],
		],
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
	return <BootScreen failed message={props.message} title={props.title} />;
}
