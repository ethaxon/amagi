import { AppLayout } from "@ethaxon/amagi-app-core/components/layout/app-layout";
import { useAppCoreHostConfig } from "@ethaxon/amagi-app-core/infra/app";
import { useAppCoreAuthService } from "@ethaxon/amagi-app-core/infra/auth";
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router";
import { TanStackRouterDevtools } from "@tanstack/react-router-devtools";
import type { Injector } from "injection-js";
import { useEffect } from "react";

const AUTH_CALLBACK_PATH_PATTERN =
	/^\/auth\/token-set\/oidc\/source\/[^/]+\/callback$/u;

function AuthCallbackBootstrap() {
	const authService = useAppCoreAuthService();
	const hostConfig = useAppCoreHostConfig();

	useEffect(() => {
		let cancelled = false;

		async function completeCallback() {
			try {
				await authService.waitForSelectedSessionSynchronization();
				if (cancelled) {
					return;
				}

				globalThis.location.replace(
					authService.isAuthenticatedSnapshot()
						? hostConfig.authenticatedHomePath
						: "/welcome",
				);
			} catch {
				if (!cancelled) {
					globalThis.location.replace("/welcome");
				}
			}
		}

		void completeCallback();

		return () => {
			cancelled = true;
		};
	}, [authService, hostConfig.authenticatedHomePath]);

	return (
		<div className="rounded-xl border border-border/70 bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
			Completing sign-in...
		</div>
	);
}

function RootContent() {
	const pathname = globalThis.location?.pathname ?? "";
	return AUTH_CALLBACK_PATH_PATTERN.test(pathname) ? (
		<AuthCallbackBootstrap />
	) : (
		<Outlet />
	);
}

const RootLayout = () => (
	<>
		<AppLayout>
			<RootContent />
		</AppLayout>
		<TanStackRouterDevtools />
	</>
);

export interface AppRouterContext {
	injector: Injector;
}

export const Route = createRootRouteWithContext<AppRouterContext>()({
	component: RootLayout,
});
