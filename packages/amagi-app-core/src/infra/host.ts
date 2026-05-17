import type { ClientRuntime } from "@ethaxon/amagi-auth-client";
import {
	InjectionToken,
	type Injector,
	type Provider,
	ReflectiveInjector,
} from "injection-js";
import { useAppCoreInjection } from "./injector";

export const APP_CORE_CLIENT_RUNTIME = new InjectionToken<ClientRuntime>(
	"APP_CORE_CLIENT_RUNTIME",
);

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
		"The UI, UX, and routing shell now live in the shared app core. Hosts only provide auth runtime, data adapters, and capabilities.",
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

export interface CreateAppCoreInjectorOptions {
	clientRuntime: ClientRuntime;
	hostConfig?: Partial<AppCoreHostConfig>;
	providers?: Provider[];
}

export function createAppCoreInjector(
	options: CreateAppCoreInjectorOptions,
): ReflectiveInjector {
	return ReflectiveInjector.resolveAndCreate([
		{
			provide: APP_CORE_CLIENT_RUNTIME,
			useValue: options.clientRuntime,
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
