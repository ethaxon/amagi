import { AppLayout } from "@ethaxon/amagi-app-core/components/layout/app-layout";
import { useAppCoreHostConfig } from "@ethaxon/amagi-app-core/infra/host";
import {
	isClientRuntimeAuthenticated,
	useAppCoreClientRuntime,
} from "@ethaxon/amagi-app-core/infra/runtime";
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router";
import { TanStackRouterDevtools } from "@tanstack/react-router-devtools";
import type { ReflectiveInjector } from "injection-js";
import { useEffect } from "react";

const AUTH_CALLBACK_PATH_PATTERN =
	/^\/auth\/token-set\/oidc\/source\/[^/]+\/callback$/u;

function AuthCallbackBootstrap() {
	const runtime = useAppCoreClientRuntime();
	const hostConfig = useAppCoreHostConfig();

	useEffect(() => {
		let cancelled = false;

		async function completeCallback() {
			try {
				await runtime.ensureReady();
				if (cancelled) {
					return;
				}

				const snapshot = runtime.getSnapshot();
				globalThis.location.replace(
					isClientRuntimeAuthenticated(snapshot)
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
	}, [hostConfig.authenticatedHomePath, runtime]);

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
	injector: ReflectiveInjector;
}

export const Route = createRootRouteWithContext<AppRouterContext>()({
	component: RootLayout,
});
