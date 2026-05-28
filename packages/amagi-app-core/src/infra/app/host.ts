import {
	InjectionToken,
	type Injector,
	type Provider,
	ReflectiveInjector,
} from "injection-js";
import type { AmagiAuthClient } from "../auth/client";
import {
	APP_CORE_AUTH_CLIENT_FACTORY,
	type CreateAppCoreAuthClientOptions,
} from "../auth/service";
import {
	APP_CORE_DESTROY_REF,
	type AppCoreDestroyRef,
	createAppCoreDestroyRef,
} from "./destroy-ref";
import { useAppCoreInjection } from "./injector";

export const AppCoreAuthenticatedHomePath = {
	Libraries: "/libraries",
	Sync: "/sync",
	ClientSettings: "/client-settings",
} as const;

export type AppCoreAuthenticatedHomeRoute =
	(typeof AppCoreAuthenticatedHomePath)[keyof typeof AppCoreAuthenticatedHomePath];

export interface AppCoreHostConfig {
	shellEyebrow: string;
	shellTitle: string;
	shellDescription: string;
	authenticatedHomePath: AppCoreAuthenticatedHomeRoute;
	authenticatedHomeLabel: string;
}

export const DEFAULT_APP_CORE_HOST_CONFIG: AppCoreHostConfig = {
	shellEyebrow: "Amagi App Core",
	shellTitle: "Bookmark control plane",
	shellDescription:
		"The UI, UX, and routing shell now live in the shared app core. Hosts only provide auth client adapters, data adapters, and capabilities.",
	authenticatedHomePath: AppCoreAuthenticatedHomePath.Libraries,
	authenticatedHomeLabel: "Go to libraries",
};

export const APP_CORE_HOST_CONFIG = new InjectionToken<AppCoreHostConfig>(
	"APP_CORE_HOST_CONFIG",
);

export function resolveAppCoreHostConfig(
	injector: Pick<Injector, "get">,
): AppCoreHostConfig {
	return injector.get(APP_CORE_HOST_CONFIG, DEFAULT_APP_CORE_HOST_CONFIG);
}

export function useAppCoreHostConfig(): AppCoreHostConfig {
	return useAppCoreInjection(APP_CORE_HOST_CONFIG);
}

export interface CreateAppCoreHostProvidersOptions {
	createAuthClient(options: CreateAppCoreAuthClientOptions): AmagiAuthClient;
}

export interface CreateAppCoreInjectorOptions {
	hostProviders: Provider[];
	hostConfig?: Partial<AppCoreHostConfig>;
	providers?: Provider[];
}

export function createAppCoreHostProviders(
	options: CreateAppCoreHostProvidersOptions,
): Provider[] {
	return [
		{
			provide: APP_CORE_AUTH_CLIENT_FACTORY,
			useValue: {
				createClient: options.createAuthClient,
			},
		},
	];
}

export function createAppCoreInjector(
	options: CreateAppCoreInjectorOptions,
): Injector {
	return ReflectiveInjector.resolveAndCreate([
		...options.hostProviders,
		{
			provide: APP_CORE_DESTROY_REF,
			useValue: createAppCoreDestroyRef(),
		},
		{
			provide: APP_CORE_HOST_CONFIG,
			useValue: {
				...DEFAULT_APP_CORE_HOST_CONFIG,
				...(options.hostConfig ?? {}),
			},
		},
		...(options.providers ?? []),
	]);
}

export function disposeAppCoreInjector(injector: Injector): void {
	(injector.get(APP_CORE_DESTROY_REF) as AppCoreDestroyRef).destroy();
}
