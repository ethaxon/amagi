import { useAppServices } from "./services-context";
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

export function useAppCoreHostConfig() {
	return useAppServices().hostConfig;
}
