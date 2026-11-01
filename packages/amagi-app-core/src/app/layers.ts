import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { combineLatest, filter, switchMap, take, takeUntil } from "rxjs";
import { createAppCoreApiClientFactory } from "../api-client/client";
import { createDefaultAuthHttpInterceptor } from "../auth/http-interceptor";
import { LoginSessionStorage } from "../auth/login-session-storage";
import { AuthService } from "../auth/service";
import { CaptureService } from "../capture";
import { createFetchHttpService } from "../http/service";
import { ServerConnectionService } from "../server-connection/service";
import { SettingsService } from "../settings/service";
import { ViewSessionService } from "../view-session/service";
import { createAppCoreDestroyRef } from "./destroy-ref";
import {
	AuthEntryFactory,
	CaptureRequest,
	FetchImpl,
	HostConfig,
	InstallationLoader,
	LocalBookmarkSync,
	OriginPermission,
	PublicHttp,
	type RequiredHostService,
	ScheduledSync,
	SettingsInitializer,
	Storage,
	TabCapture,
	WebAuthn,
} from "./ports";

export * from "./ports";

// Host adapters can register cleanup before domain services are constructed.

export class Lifetime extends Context.Service<Lifetime>()("amagi/Lifetime", {
	make: Effect.acquireRelease(Effect.sync(createAppCoreDestroyRef), (ref) =>
		Effect.sync(() => ref.destroy()),
	),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

export function httpLayer(fetchImpl: typeof fetch) {
	return Layer.merge(
		Layer.succeed(FetchImpl, fetchImpl),
		Layer.succeed(PublicHttp, createFetchHttpService({ fetchImpl })),
	);
}

// Domain services built above the host layer.

export class Settings extends Context.Service<Settings>()("amagi/Settings", {
	make: Effect.gen(function* () {
		const service = new SettingsService({
			storageService: yield* Storage,
			destroyRef: yield* Lifetime,
		});
		service.init$.next(yield* SettingsInitializer);
		return service;
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

export class ServerConnection extends Context.Service<ServerConnection>()(
	"amagi/ServerConnection",
	{
		make: Effect.gen(function* () {
			const service = new ServerConnectionService({
				destroyRef: yield* Lifetime,
				settingsService: yield* Settings,
				httpService: yield* PublicHttp,
			});
			service.init$.next();
			return service;
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make);
}

export class Auth extends Context.Service<Auth>()("amagi/Auth", {
	make: Effect.gen(function* () {
		const { sharedSession } = yield* Storage;
		const service = new AuthService({
			loginStorage: sharedSession
				? new LoginSessionStorage({
						area: sharedSession,
						crypto: (yield* HostConfig).crypto,
					})
				: null,
			fetchImpl: yield* FetchImpl,
			destroyRef: yield* Lifetime,
			settingsService: yield* Settings,
			serverConnectionService: yield* ServerConnection,
			entryFactory: yield* AuthEntryFactory,
		});
		service.init$.next();
		return service;
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

export class AuthenticatedHttp extends Context.Service<AuthenticatedHttp>()(
	"amagi/AuthenticatedHttp",
	{
		make: Effect.gen(function* () {
			return createFetchHttpService({
				fetchImpl: yield* FetchImpl,
				interceptors: [
					createDefaultAuthHttpInterceptor({
						settingsService: yield* Settings,
						authService: yield* Auth,
					}),
				],
			});
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make);
}

/** A host layer may replace it, as tests do. */
export class ApiClient extends Context.Service<ApiClient>()("amagi/ApiClient", {
	make: Effect.gen(function* () {
		const load = yield* InstallationLoader;
		const { clientApp, crypto } = yield* HostConfig;
		const auth = yield* Auth;
		const lifetime = yield* Lifetime;
		// Keep the proof in memory only. Token renewal leaves the login intact.
		let vaultContext: string | undefined;
		const subscription = auth.loginInvalidated$.subscribe(() => {
			vaultContext = undefined;
		});
		lifetime.onDestroy(() => subscription.unsubscribe());
		const { local } = yield* Storage;
		return createAppCoreApiClientFactory({
			httpService: yield* AuthenticatedHttp,
			vaultContext: () => (vaultContext ??= crypto.randomUuid()),
			loadInstallation: () => load({ clientApp, storage: local }),
		});
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

export class ViewSession extends Context.Service<ViewSession>()(
	"amagi/ViewSession",
	{
		make: Effect.gen(function* () {
			return new ViewSessionService({
				destroyRef: yield* Lifetime,
				authService: yield* Auth,
				resumes: (yield* HostConfig).resumesViewSession === true,
			});
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make);
}

export class Capture extends Context.Service<Capture>()("amagi/Capture", {
	make: Effect.gen(function* () {
		const viewSession = yield* ViewSession;
		const capture = new CaptureService({
			crypto: (yield* HostConfig).crypto,
			storageService: yield* Storage,
			viewSession,
		});
		const receive = yield* CaptureRequest;
		if (receive) {
			const auth = yield* Auth;
			const lifetime = yield* Lifetime;
			combineLatest([auth.isAuthenticated$, viewSession.opened$])
				.pipe(
					filter(([authenticated]) => authenticated),
					take(1),
					switchMap(() => receive().catch(() => null)),
					takeUntil(auth.loginInvalidated$),
					takeUntil(lifetime.destroyed$),
				)
				.subscribe((page) => {
					if (page) capture.begin(page);
				});
		}
		return capture;
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

/** The assembled services the Solid UI consumes through `AppServicesProvider`. */
export class App extends Context.Service<App>()("amagi/App", {
	make: Effect.gen(function* () {
		return {
			settings: yield* Settings,
			auth: yield* Auth,
			serverConnection: yield* ServerConnection,
			createApiClient: yield* ApiClient,
			localBookmarkSync: yield* LocalBookmarkSync,
			scheduledSync: yield* ScheduledSync,
			tabCapture: yield* TabCapture,
			capture: yield* Capture,
			viewSession: yield* ViewSession,
			storageService: yield* Storage,
			requestOriginPermission: yield* OriginPermission,
			webAuthn: yield* WebAuthn,
			hostConfig: yield* HostConfig,
		} as const;
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
export type AppServices = Context.Service.Shape<typeof App>;

/**
 * What a host composition root hands to `createAppContainer`: every required
 * port, with access to the application lifetime. Its outputs override the
 * defaults and, for services such as `ApiClient`, the domain.
 */
export type AppHostLayer<E = never> = Layer.Layer<
	RequiredHostService,
	E,
	Lifetime
>;

const domainLayer = Layer.mergeAll(ApiClient.layer, Capture.layer).pipe(
	Layer.provideMerge(ViewSession.layer),
	Layer.provideMerge(AuthenticatedHttp.layer),
	Layer.provideMerge(Auth.layer),
	Layer.provideMerge(ServerConnection.layer),
	Layer.provideMerge(Settings.layer),
);

/**
 * Domain services and the assembled `App`. Its requirements are exactly the
 * host contract: the required ports and the application lifetime.
 */
export const appDomainLayer = App.layer.pipe(Layer.provideMerge(domainLayer));

export interface AppContainer extends AsyncDisposable {
	readonly ready: Promise<AppServices>;
}

export function createAppContainer<E>(
	hostLayer: AppHostLayer<E>,
): AppContainer {
	// One layer value, memoized per runtime: it is built once beneath the
	// domain and merged again on top so host overrides win over domain defaults.
	const host = hostLayer.pipe(Layer.provideMerge(Lifetime.layer));
	const managedRuntime = ManagedRuntime.make(
		App.layer.pipe(
			Layer.provide(
				Layer.merge(domainLayer.pipe(Layer.provideMerge(host)), host),
			),
		),
	);
	return {
		ready: managedRuntime.runPromise(App).catch(async (error: unknown) => {
			await managedRuntime.dispose();
			throw error;
		}),
		[Symbol.asyncDispose]: () => managedRuntime.dispose(),
	};
}
