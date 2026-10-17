import { Context, Effect, Layer, ManagedRuntime } from "effect";
import type { AmagiAuthClientEntry } from "../auth/client";
import {
	AuthService,
	type CreateAppCoreAuthEntryOptions,
} from "../auth/service";
import type { AppCoreDashboardClientFactory } from "../dashboard-client";
import { EndpointsService } from "../endpoints/service";
import { createDefaultAuthHttpInterceptor } from "../http/auth-interceptor";
import { createFetchHttpService, type HttpService } from "../http/service";
import type { AppCoreManualSyncClient } from "../manual-sync";
import { MessageService } from "../message/service";
import {
	type AppCoreSettingsInitializer,
	SettingsService,
} from "../settings/service";
import type { StorageService } from "../storage/service";
import { type AppCoreDestroyRef, createAppCoreDestroyRef } from "./destroy-ref";
import { type AppCoreHostConfig, DEFAULT_APP_CORE_HOST_CONFIG } from "./host";

export interface AppHostOptions {
	readonly storageService: StorageService;
	readonly createAuthEntry: (
		options: CreateAppCoreAuthEntryOptions & {
			httpService: HttpService;
			storageService: StorageService;
		},
	) => AmagiAuthClientEntry;
	readonly createDashboardClient: (
		http: HttpService,
	) => AppCoreDashboardClientFactory;
	readonly manualSync: AppCoreManualSyncClient | null;
	readonly hostConfig?: Partial<AppCoreHostConfig>;
	readonly fetchImpl?: typeof fetch;
	readonly settingsInitializer?: AppCoreSettingsInitializer;
}

export class AppHost extends Context.Service<AppHost, AppHostOptions>()(
	"amagi/AppHost",
) {}
class Lifetime extends Context.Service<Lifetime, AppCoreDestroyRef>()(
	"amagi/Lifetime",
) {}
class PublicHttp extends Context.Service<PublicHttp, HttpService>()(
	"amagi/PublicHttp",
) {}
class Settings extends Context.Service<Settings, SettingsService>()(
	"amagi/Settings",
) {}
class Endpoints extends Context.Service<Endpoints, EndpointsService>()(
	"amagi/Endpoints",
) {}
class Auth extends Context.Service<Auth, AuthService>()("amagi/Auth") {}

const lifetime = Layer.effect(
	Lifetime,
	Effect.acquireRelease(Effect.sync(createAppCoreDestroyRef), (ref) =>
		Effect.sync(() => ref.destroy()),
	),
);
const publicHttp = Layer.effect(
	PublicHttp,
	Effect.gen(function* () {
		const { fetchImpl } = yield* AppHost;
		return createFetchHttpService({ fetchImpl });
	}),
);
const settings = Layer.effect(
	Settings,
	Effect.gen(function* () {
		const { storageService, settingsInitializer } = yield* AppHost;
		const service = new SettingsService({
			storageService,
			destroyRef: yield* Lifetime,
		});
		service.init$.next(settingsInitializer);
		return service;
	}),
);
const endpoints = Layer.effect(
	Endpoints,
	Effect.gen(function* () {
		const service = new EndpointsService({
			destroyRef: yield* Lifetime,
			settingsService: yield* Settings,
			httpService: yield* PublicHttp,
		});
		service.init$.next();
		return service;
	}),
);
const auth = Layer.effect(
	Auth,
	Effect.gen(function* () {
		const host = yield* AppHost;
		const httpService = yield* PublicHttp;
		const service = new AuthService({
			destroyRef: yield* Lifetime,
			settingsService: yield* Settings,
			endpointsService: yield* Endpoints,
			entryFactory: {
				createEntry: (options) =>
					host.createAuthEntry({
						...options,
						httpService,
						storageService: host.storageService,
					}),
			},
		});
		service.init$.next();
		return service;
	}),
);

const appServices = Effect.gen(function* () {
	const host = yield* AppHost;
	const settings = yield* Settings;
	const auth = yield* Auth;
	const http = createFetchHttpService({
		fetchImpl: host.fetchImpl,
		interceptors: [
			createDefaultAuthHttpInterceptor({
				settingsService: settings,
				authService: auth,
			}),
		],
	});
	return {
		settings,
		auth,
		endpoints: yield* Endpoints,
		message: new MessageService(),
		dashboardClient: host.createDashboardClient(http),
		manualSync: host.manualSync,
		hostConfig: { ...DEFAULT_APP_CORE_HOST_CONFIG, ...host.hostConfig },
	} as const;
});
export type AppServices = Effect.Success<typeof appServices>;

export const appDomainLayer = auth.pipe(
	Layer.provideMerge(endpoints),
	Layer.provideMerge(Layer.merge(settings, publicHttp)),
	Layer.provideMerge(lifetime),
);

export function createAppContainer(host: AppHostOptions) {
	const managedRuntime = ManagedRuntime.make(
		appDomainLayer.pipe(Layer.provideMerge(Layer.succeed(AppHost, host))),
	);
	return {
		ready: managedRuntime
			.runPromise(appServices)
			.catch(async (error: unknown) => {
				await managedRuntime.dispose();
				throw error;
			}),
		dispose: () => managedRuntime.dispose(),
	};
}
