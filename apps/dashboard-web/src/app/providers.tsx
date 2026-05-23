import {
	APP_CORE_DASHBOARD_CLIENT_FACTORY,
	AppCore,
	type AppCoreDashboardClientFactory,
	createAppCoreHostProviders,
	createAppCoreInjector,
	provideAuth,
	provideEndpoints,
	provideSettings,
	provideStorageService,
} from "@ethaxon/amagi-app-core";
import { runAppInitializers } from "@ethaxon/amagi-app-core/infra/app";
import {
	AmagiAuthHost,
	createAmagiAuthRoutePaths,
} from "@ethaxon/amagi-app-core/infra/auth";
import { createAmagiAuthClient } from "@ethaxon/amagi-app-core/infra/auth/web";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Provider as InjectionProvider } from "injection-js";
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

function createDashboardAuthHandle(options: {
	settings: DashboardClientSettings;
	source: string;
	storageService: ReturnType<typeof createDashboardStorageService>;
}) {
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
			persistentStore: options.storageService.createPersistentRecordStore(
				`auth.${options.source}`,
			),
			sessionStore: options.storageService.createSessionRecordStore(
				`auth.${options.source}`,
			),
		}),
	};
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

function createDashboardInjector() {
	const storageService = createDashboardStorageService({
		persistentStorage: getDashboardPersistentStorage(),
		sessionStorage: getDashboardSessionStorage(),
	});
	const providers: InjectionProvider[] = [
		provideStorageService(storageService),
		...provideSettings(),
		...provideEndpoints(),
		...provideAuth(),
		{
			provide: APP_CORE_DASHBOARD_CLIENT_FACTORY,
			useValue: dashboardClientFactory,
		},
	];

	const injector = createAppCoreInjector({
		hostProviders: createAppCoreHostProviders({
			createAuthClient: ({ settings, source }) =>
				createDashboardAuthHandle({
					settings: settings as DashboardClientSettings,
					source,
					storageService,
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
