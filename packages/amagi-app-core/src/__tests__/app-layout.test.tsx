// @vitest-environment happy-dom

import { cleanup, fireEvent, render, within } from "@solidjs/testing-library";
import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { AppServicesProvider, createAppContainer } from "../app";
import { AppLayout } from "../components/layout/app-layout";
import { ConnectionStatus } from "../server-connection";
import { createTestSnapshot, testHostLayer } from "../testing/host.fixture";

const { mockLocation } = vi.hoisted(() => ({
	mockLocation: { pathname: "/welcome", searchStr: "" },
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
	useNavigate: () => () => Promise.resolve(),
}));

afterEach(() => {
	cleanup();
});

describe("AppLayout", () => {
	it("keeps welcome and client settings visible before sign-in while hiding protected nav", async () => {
		mockLocation.pathname = "/welcome";
		const appContainer = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot({
					connectionStatus: ConnectionStatus.Unreachable,
				}),
				hostConfig: { surfaceName: "Popup" },
			}),
		);
		onTestFinished(() => appContainer[Symbol.asyncDispose]());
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

		expect(markup).toContain("Popup");
		expect(markup).toContain("Welcome");
		expect(markup).toContain("Client Settings");
		expect(markup).toContain("Welcome route body");
		expect(markup).not.toContain('href="/libraries"');
		expect(markup).not.toContain('href="/search"');
		expect(markup).not.toContain('href="/capture"');
		expect(markup).not.toContain('href="/sync"');
	});

	it("shows protected nav and active session badge only after authentication", async () => {
		mockLocation.pathname = "/libraries";
		const appContainer = createAppContainer(
			testHostLayer({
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
								loginPath: "/api/v1/auth/start/default",
								configProjectionPath: "/api/v1/auth/projection/default",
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
		);
		onTestFinished(() => appContainer[Symbol.asyncDispose]());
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
		expect(markup).not.toContain('href="/welcome"');

		const linksIn = (selector: string) =>
			[...container.querySelectorAll(`${selector} a`)].map((link) =>
				link.getAttribute("href"),
			);
		expect(linksIn(".app-rail nav > ul:first-child")).toEqual([
			"/libraries",
			"/search",
			"/capture",
			"/sync",
			"/conflicts",
			"/spokes",
			"/vault",
		]);
		expect(linksIn(".app-rail li[data-starts-run]")).toEqual([
			"/sync",
			"/vault",
		]);
		expect(markup).not.toContain("Planned");
		expect(linksIn(".app-tabs")).toEqual([
			"/libraries",
			"/search",
			"/sync",
			"/client-settings",
		]);
		expect(linksIn(".app-strip")).toEqual(["/capture"]);
		expect(linksIn(".more-menu")).toEqual(["/conflicts", "/spokes", "/vault"]);
	});

	it("does not present an enabled but unauthenticated source as the active session", async () => {
		mockLocation.pathname = "/welcome";
		const appContainer = createAppContainer(
			testHostLayer({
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
								loginPath: "/api/v1/auth/start/default",
								configProjectionPath: "/api/v1/auth/projection/default",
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
		);
		onTestFinished(() => appContainer[Symbol.asyncDispose]());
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
		expect(markup).toContain("Not signed in");
	});

	it("hides protected nav when session reports an empty-string authorization header", async () => {
		mockLocation.pathname = "/welcome";
		const appContainer = createAppContainer(
			testHostLayer({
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
								loginPath: "/api/v1/auth/start/default",
								configProjectionPath: "/api/v1/auth/projection/default",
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
		);
		onTestFinished(() => appContainer[Symbol.asyncDispose]());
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

	it("opens the matching route and search string in full page from compact strip", async () => {
		mockLocation.pathname = "/conflicts";
		mockLocation.searchStr = "?from=sync&libraryId=lib-1";
		const openInFullPage = vi.fn();
		const appContainer = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot({
					connectionStatus: ConnectionStatus.Reachable,
				}),
				hostConfig: { surfaceName: "Popup", openInFullPage },
			}),
		);
		onTestFinished(() => {
			mockLocation.searchStr = "";
			return appContainer[Symbol.asyncDispose]();
		});
		const services = await appContainer.ready;
		await services.auth.whenAuthenticatedReady();

		const { container } = render(() => (
			<AppServicesProvider services={services}>
				<AppLayout>
					<div>Conflicts body</div>
				</AppLayout>
			</AppServicesProvider>
		));
		const strip = container.querySelector(".app-strip");
		expect(strip).not.toBeNull();
		const button = within(strip as HTMLElement).getByRole("button", {
			name: "Open in full page",
		});
		fireEvent.click(button);
		expect(openInFullPage).toHaveBeenCalledWith(
			"/conflicts?from=sync&libraryId=lib-1",
		);
	});
});
