// @vitest-environment happy-dom

import { cleanup, render } from "@solidjs/testing-library";
import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { AppLayout } from "../components/layout/app-layout";
import { AppServicesProvider, createAppContainer } from "../infra/app";
import { ConnectionStatus } from "../infra/endpoints";
import { createTestSnapshot, testHostOptions } from "./host-fixtures";

const { mockLocation } = vi.hoisted(() => ({
	mockLocation: { pathname: "/welcome" },
}));

type MockLinkProps = JSX.AnchorHTMLAttributes<HTMLAnchorElement> & {
	children?: JSX.Element;
	to: string;
};

vi.mock("@tanstack/solid-router", () => ({
	Link: (props: MockLinkProps) => (
		<a {...omit(props, "to", "children")} href={props.to}>
			{props.children}
		</a>
	),
	useLocation: () => () => mockLocation,
}));

afterEach(() => {
	cleanup();
});

describe("AppLayout", () => {
	it("keeps welcome and client settings visible before sign-in while hiding protected nav", async () => {
		mockLocation.pathname = "/welcome";
		const appContainer = createAppContainer({
			...testHostOptions({
				snapshot: createTestSnapshot({
					connectionStatus: ConnectionStatus.Unreachable,
				}),
			}),
			hostConfig: {
				shellEyebrow: "Extension Popup",
				shellTitle: "Sync and cloud bookmarks",
			},
		});
		onTestFinished(() => appContainer.dispose());
		const services = await appContainer.ready;
		await services.auth.whenAuthenticatedReady();

		const { container } = render(() => (
			<AppServicesProvider services={services}>
				<AppLayout>
					<div>Welcome route body</div>
				</AppLayout>
			</AppServicesProvider>
		));
		const markup = container.innerHTML;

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
		const appContainer = createAppContainer({
			...testHostOptions({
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
							subject: "user-1",
							authorizationHeader: "Bearer token-1",
							syncSettled: true,
							syncInFlight: false,
							loginInFlight: false,
							lastSyncError: null,
						},
					},
				}),
			}),
		});
		onTestFinished(() => appContainer.dispose());
		const services = await appContainer.ready;
		await services.auth.whenAuthenticatedReady();

		const { container } = render(() => (
			<AppServicesProvider services={services}>
				<AppLayout>
					<div>Libraries body</div>
				</AppLayout>
			</AppServicesProvider>
		));
		const markup = container.innerHTML;

		expect(markup).toContain('href="/libraries"');
		expect(markup).toContain('href="/sync"');
		expect(markup).toContain("Default Tenant");
	});

	it("does not present an enabled but unauthenticated source as the active session", async () => {
		mockLocation.pathname = "/welcome";
		const appContainer = createAppContainer({
			...testHostOptions({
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
							subject: null,
							authorizationHeader: null,
							syncSettled: true,
							syncInFlight: false,
							loginInFlight: false,
							lastSyncError: null,
						},
					},
				}),
			}),
		});
		onTestFinished(() => appContainer.dispose());
		const services = await appContainer.ready;
		await services.auth.whenAuthenticatedReady();

		const { container } = render(() => (
			<AppServicesProvider services={services}>
				<AppLayout>
					<div>Welcome body</div>
				</AppLayout>
			</AppServicesProvider>
		));
		const markup = container.innerHTML;

		expect(markup).not.toContain("Default Tenant");
		expect(markup).toContain("Active session</span>");
		expect(markup).toContain(">None</span>");
	});

	it("hides protected nav when session reports an empty-string authorization header", async () => {
		mockLocation.pathname = "/welcome";
		const appContainer = createAppContainer({
			...testHostOptions({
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
							subject: "user-1",
							authorizationHeader: "   ",
							syncSettled: true,
							syncInFlight: false,
							loginInFlight: false,
							lastSyncError: null,
						},
					},
				}),
			}),
		});
		onTestFinished(() => appContainer.dispose());
		const services = await appContainer.ready;
		await services.auth.whenAuthenticatedReady();

		const { container } = render(() => (
			<AppServicesProvider services={services}>
				<AppLayout>
					<div>Welcome body</div>
				</AppLayout>
			</AppServicesProvider>
		));
		const markup = container.innerHTML;

		expect(markup).not.toContain('href="/libraries"');
		expect(markup).not.toContain('href="/sync"');
		expect(markup).not.toContain("Default Tenant");
	});
});
