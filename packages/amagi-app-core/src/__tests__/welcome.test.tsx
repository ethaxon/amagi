// @vitest-environment happy-dom

import { cleanup, render, screen } from "@solidjs/testing-library";
import type { JSX } from "@solidjs/web";
import { Loading, omit } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { AppServicesProvider, createAppContainer } from "../infra/app";
import { ConnectionStatus } from "../infra/endpoints";
import { defaultClientSettings } from "../infra/settings";
import { resolveWelcomeState, WelcomeRouteComponent } from "../routes/welcome";
import { createTestSnapshot, testHostOptions } from "./host-fixtures";

type MockLinkProps = JSX.AnchorHTMLAttributes<HTMLAnchorElement> & {
	children?: JSX.Element;
	to: string;
};

vi.mock("@tanstack/solid-router", () => ({
	createFileRoute: () => () => ({}),
	Link: (props: MockLinkProps) => (
		<a {...omit(props, "to", "children")} href={props.to}>
			{props.children}
		</a>
	),
	Navigate: (props: { to: string }) => <div data-navigate-to={props.to} />,
	redirect: (input: unknown) => input,
}));

afterEach(() => {
	cleanup();
});

async function renderWelcome(
	snap: ReturnType<typeof createTestSnapshot>,
): Promise<void> {
	const appContainer = createAppContainer({
		...testHostOptions({ snapshot: snap }),
	});
	onTestFinished(() => appContainer.dispose());
	const services = await appContainer.ready;
	await services.auth.whenAuthenticatedReady();
	render(() => (
		<Loading fallback={<div>Loading welcome route</div>}>
			<AppServicesProvider services={services}>
				<WelcomeRouteComponent />
			</AppServicesProvider>
		</Loading>
	));
}

describe("resolveWelcomeState", () => {
	it("returns needs-configuration when API URL is empty", () => {
		expect(
			resolveWelcomeState({
				authenticated: false,
				settings: {
					...defaultClientSettings(""),
					enabledAuthSources: ["default"],
				},
				connectionStatus: ConnectionStatus.Unknown,
			}),
		).toBe("needs-configuration");
	});

	it("returns needs-configuration when server is not reachable", () => {
		expect(
			resolveWelcomeState({
				authenticated: false,
				settings: {
					...defaultClientSettings("http://127.0.0.1:7800"),
					enabledAuthSources: ["default"],
				},
				connectionStatus: ConnectionStatus.Unreachable,
			}),
		).toBe("needs-configuration");
	});

	it("returns needs-login when configured + reachable but no session", () => {
		expect(
			resolveWelcomeState({
				authenticated: false,
				settings: {
					...defaultClientSettings("http://127.0.0.1:7800"),
					enabledAuthSources: ["default"],
				},
				connectionStatus: ConnectionStatus.Reachable,
			}),
		).toBe("needs-login");
	});

	it("returns authenticated when the selected session has an authorization header", () => {
		expect(
			resolveWelcomeState({
				authenticated: true,
				settings: {
					...defaultClientSettings("http://127.0.0.1:7800"),
					enabledAuthSources: ["default"],
				},
				connectionStatus: ConnectionStatus.Reachable,
			}),
		).toBe("authenticated");
	});
});

describe("WelcomeRouteComponent", () => {
	it("renders needs-configuration card with link to client settings", async () => {
		await renderWelcome(
			createTestSnapshot({ settings: defaultClientSettings("") }),
		);

		expect(await screen.findByText("Configure the client")).toBeTruthy();
		expect(screen.getByText("Needs configuration")).toBeTruthy();
		expect(
			screen
				.getByRole("link", { name: "Open client settings" })
				.getAttribute("href"),
		).toBe("/client-settings");
		expect(screen.queryByText("Sign in to continue")).toBeNull();
	});

	it("renders sign-in matrix intersected with server meta", async () => {
		await renderWelcome(
			createTestSnapshot({
				connectionStatus: ConnectionStatus.Reachable,
				connectionMessage: "ok",
				meta: {
					service: "amagi",
					defaultOidcSource: "default",
					oidcSources: [
						{
							source: "default",
							displayName: "Default",
							type: "oidc-token-set",
							loginPath: "/api/auth/start/default",
							configProjectionPath: "/api/auth/projection/default",
						},
					],
				},
			}),
		);

		expect(await screen.findByText("Sign in to continue")).toBeTruthy();
		expect(screen.getByText("Default")).toBeTruthy();
		expect(
			screen.getByRole("link", { name: "Need more settings?" }),
		).toBeTruthy();
		expect(screen.queryByText("Configure the client")).toBeNull();
	});

	it("hides login button when enabled sources do not intersect server meta", async () => {
		await renderWelcome(
			createTestSnapshot({
				connectionStatus: ConnectionStatus.Reachable,
				meta: {
					service: "amagi",
					defaultOidcSource: "other",
					oidcSources: [
						{
							source: "other",
							displayName: "Other",
							type: "oidc-token-set",
							loginPath: "/api/auth/start/other",
							configProjectionPath: "/api/auth/projection/other",
						},
					],
				},
			}),
		);

		expect(
			await screen.findByText(/No enabled auth source matches the server meta/),
		).toBeTruthy();
	});
});
