import {
	APP_CORE_DASHBOARD_CLIENT_FACTORY,
	APP_CORE_HTTP_SERVICE,
	AppCore,
	type AppCoreDashboardClientFactory,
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
	createAmagiAuthRoutePaths,
	createStorageAreaRecordStore,
} from "@ethaxon/amagi-app-core/infra/auth";
import { AmagiAuthClient } from "@ethaxon/amagi-app-core/infra/auth/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Provider as InjectionProvider, Injector } from "injection-js";
import { useEffect, useRef, useState } from "react";

import { createDashboardApiClient } from "../api";
import { createDashboardStorageService } from "../infra/storage/service";
import type { DashboardClientSettings } from "../state";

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

function createDashboardAuthClient(options: {
	settings: DashboardClientSettings;
	source: string;
	storageService: ReturnType<typeof createDashboardStorageService>;
	endpointSnapshot$: ConstructorParameters<
		typeof AmagiAuthClient
	>[0]["endpointSnapshot$"];
}) {
	const defaultPostAuthRedirectUri =
		typeof globalThis.location?.origin === "string"
			? new URL(
					createAmagiAuthRoutePaths({ oidcSource: options.source })
						.callbackPath,
					globalThis.location.origin,
				).toString()
			: undefined;

	return new AmagiAuthClient({
		baseUrl: options.settings.apiBaseUrl,
		host: AmagiAuthHost.Dashboard,
		oidcSource: options.source,
		endpointSnapshot$: options.endpointSnapshot$,
		defaultPostAuthRedirectUri,
		persistentStore: createStorageAreaRecordStore({
			storageArea: options.storageService.local,
			prefix: `amagi.dashboard.auth.${options.source}.`,
		}),
		sessionStore: createStorageAreaRecordStore({
			storageArea: options.storageService.session,
			prefix: `amagi.dashboard.auth.${options.source}.`,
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

function createDashboardInjector() {
	const storageOptions = {
		persistentStorage: getDashboardPersistentStorage(),
		sessionStorage: getDashboardSessionStorage(),
	};
	const storageService = createDashboardStorageService(storageOptions);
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
				createDashboardClientFactory(
					injector.get(APP_CORE_HTTP_SERVICE) as HttpService,
				),
			deps: [Injector],
		},
	];

	const injector = createAppCoreInjector({
		hostProviders: createAppCoreHostProviders({
			createAuthClient: ({ settings, source, endpointSnapshot$ }) =>
				createDashboardAuthClient({
					settings: settings as DashboardClientSettings,
					source,
					storageService,
					endpointSnapshot$,
				}),
		}),
		providers,
	});
	return injector;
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
	const [injector] = useState(() => createDashboardInjector());
	const [bootstrapError, setBootstrapError] = useState<string | null>(null);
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
				<DashboardBootstrapNotice
					message={bootstrapError}
					title="Dashboard bootstrap failed"
				/>
			) : null}
			<AppCore injector={injector} />
		</QueryClientProvider>
	);
}

function DashboardBootstrapNotice({
	message,
	title,
}: {
	message: string;
	title: string;
}) {
	return (
		<div className="bg-slate-950 px-6 py-4 text-slate-100">
			<div className="mx-auto flex max-w-4xl flex-col gap-2 rounded-2xl border border-rose-500/40 bg-rose-950/40 p-4 shadow-lg shadow-slate-950/30">
				<p className="text-xs uppercase tracking-[0.3em] text-slate-400">
					Amagi Dashboard
				</p>
				<h1 className="text-base font-semibold">{title}</h1>
				<p className="text-sm text-slate-300">{message}</p>
			</div>
		</div>
	);
}
