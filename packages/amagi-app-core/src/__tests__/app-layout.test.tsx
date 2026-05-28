import type { AnchorHTMLAttributes, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AppLayout } from "../components/layout/app-layout";
import {
	AppCoreInjectorProvider,
	createAppCoreInjector,
	runAppInitializers,
} from "../infra/app";
import { AuthSourceSessionStatus } from "../infra/auth";
import { APP_CORE_AUTH_SERVICE, type AuthService } from "../infra/auth/service";
import { ConnectionStatus } from "../infra/endpoints";
import { createTestHostProviders, createTestSnapshot } from "./host-fixtures";

const { mockLocation } = vi.hoisted(() => ({
	mockLocation: { pathname: "/welcome" },
}));

type MockLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
	children?: ReactNode;
	to: string;
};

vi.mock("@tanstack/react-router", async () => {
	const react = await import("react");

	return {
		Link: ({ children, to, ...props }: MockLinkProps) =>
			react.createElement("a", { ...props, href: to }, children),
		useLocation: () => mockLocation,
	};
});

describe("AppLayout", () => {
	it("keeps welcome and client settings visible before sign-in while hiding protected nav", async () => {
		mockLocation.pathname = "/welcome";
		const injector = createAppCoreInjector({
			hostProviders: createTestHostProviders({
				snapshot: createTestSnapshot({
					connectionStatus: ConnectionStatus.Unreachable,
				}),
			}),
			hostConfig: {
				shellEyebrow: "Extension Popup",
				shellTitle: "Sync and cloud bookmarks",
			},
		});
		await runAppInitializers(injector);
		await (
			injector.get(APP_CORE_AUTH_SERVICE) as AuthService
		).whenAuthenticatedReady();

		const markup = renderToStaticMarkup(
			<AppCoreInjectorProvider injector={injector}>
				<AppLayout>
					<div>Welcome route body</div>
				</AppLayout>
			</AppCoreInjectorProvider>,
		);

		expect(markup).toContain("Extension Popup");
		expect(markup).toContain("Sync and cloud bookmarks");
		expect(markup).toContain("Welcome");
		expect(markup).toContain("Client Settings");
		expect(markup).toContain("Welcome route body");
		expect(markup).not.toContain('href="/libraries"');
		expect(markup).not.toContain('href="/search"');
		expect(markup).not.toContain('href="/sync"');
	});

	it("shows protected nav and active session badge only after authentication", async () => {
		mockLocation.pathname = "/libraries";
		const injector = createAppCoreInjector({
			hostProviders: createTestHostProviders({
				snapshot: createTestSnapshot({
					connectionStatus: ConnectionStatus.Reachable,
					connectionMessage: "ok",
					meta: {
						service: "amagi",
						defaultOidcSource: "default",
						oidcSources: [
							{
								source: "default",
								displayName: "Default Tenant",
								type: "oidc-token-set",
								loginPath: "/api/auth/start/default",
								configProjectionPath: "/api/auth/projection/default",
							},
						],
					},
					sessions: {
						default: {
							source: "default",
							displayName: "Default Tenant",
							status: AuthSourceSessionStatus.Authenticated,
							subject: "user-1",
							message: null,
							authorizationHeader: "Bearer token-1",
						},
					},
				}),
			}),
		});
		await runAppInitializers(injector);
		await (
			injector.get(APP_CORE_AUTH_SERVICE) as AuthService
		).whenAuthenticatedReady();

		const markup = renderToStaticMarkup(
			<AppCoreInjectorProvider injector={injector}>
				<AppLayout>
					<div>Libraries body</div>
				</AppLayout>
			</AppCoreInjectorProvider>,
		);

		expect(markup).toContain('href="/libraries"');
		expect(markup).toContain('href="/sync"');
		expect(markup).toContain("Default Tenant");
	});

	it("does not present an enabled but unauthenticated source as the active session", async () => {
		mockLocation.pathname = "/welcome";
		const injector = createAppCoreInjector({
			hostProviders: createTestHostProviders({
				snapshot: createTestSnapshot({
					connectionStatus: ConnectionStatus.Reachable,
					meta: {
						service: "amagi",
						defaultOidcSource: "default",
						oidcSources: [
							{
								source: "default",
								displayName: "Default Tenant",
								type: "oidc-token-set",
								loginPath: "/api/auth/start/default",
								configProjectionPath: "/api/auth/projection/default",
							},
						],
					},
					sessions: {
						default: {
							source: "default",
							displayName: "Default Tenant",
							status: AuthSourceSessionStatus.Unauthenticated,
							subject: null,
							message: null,
							authorizationHeader: null,
						},
					},
				}),
			}),
		});
		await runAppInitializers(injector);
		await (
			injector.get(APP_CORE_AUTH_SERVICE) as AuthService
		).whenAuthenticatedReady();

		const markup = renderToStaticMarkup(
			<AppCoreInjectorProvider injector={injector}>
				<AppLayout>
					<div>Welcome body</div>
				</AppLayout>
			</AppCoreInjectorProvider>,
		);

		expect(markup).not.toContain("Default Tenant");
		expect(markup).toContain("Active session</span>");
		expect(markup).toContain(">None</span>");
	});

	it("hides protected nav when session reports an empty-string authorization header", async () => {
		mockLocation.pathname = "/welcome";
		const injector = createAppCoreInjector({
			hostProviders: createTestHostProviders({
				snapshot: createTestSnapshot({
					connectionStatus: ConnectionStatus.Reachable,
					meta: {
						service: "amagi",
						defaultOidcSource: "default",
						oidcSources: [
							{
								source: "default",
								displayName: "Default Tenant",
								type: "oidc-token-set",
								loginPath: "/api/auth/start/default",
								configProjectionPath: "/api/auth/projection/default",
							},
						],
					},
					sessions: {
						default: {
							source: "default",
							displayName: "Default Tenant",
							status: AuthSourceSessionStatus.Authenticated,
							subject: "user-1",
							message: null,
							authorizationHeader: "   ",
						},
					},
				}),
			}),
		});
		await runAppInitializers(injector);
		await (
			injector.get(APP_CORE_AUTH_SERVICE) as AuthService
		).whenAuthenticatedReady();

		const markup = renderToStaticMarkup(
			<AppCoreInjectorProvider injector={injector}>
				<AppLayout>
					<div>Welcome body</div>
				</AppLayout>
			</AppCoreInjectorProvider>,
		);

		expect(markup).not.toContain('href="/libraries"');
		expect(markup).not.toContain('href="/sync"');
		expect(markup).not.toContain("Default Tenant");
	});
});
