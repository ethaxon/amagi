// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { filter, firstValueFrom, take } from "rxjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	AppCoreInjectorProvider,
	createAppCoreInjector,
	runAppInitializers,
} from "../infra/app";
import { AuthSourceSessionStatus } from "../infra/auth";
import { APP_CORE_AUTH_SERVICE, type AuthService } from "../infra/auth/service";
import { ConnectionStatus } from "../infra/endpoints";
import { defaultClientSettings } from "../infra/settings";
import {
	APP_CORE_SETTINGS_SERVICE,
	type SettingsService,
} from "../infra/settings/service";
import { ClientSettingsRouteComponent } from "../routes/client-settings";
import { createTestHostProviders, createTestSnapshot } from "./host-fixtures";

type MockLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
	children?: ReactNode;
	to: string;
};

vi.mock("@tanstack/react-router", async () => {
	const react = await import("react");
	return {
		createFileRoute: () => () => ({}),
		Link: ({ children, to, ...props }: MockLinkProps) =>
			react.createElement("a", { ...props, href: to }, children),
	};
});

afterEach(() => {
	cleanup();
});

async function renderMarkup(
	snap: ReturnType<typeof createTestSnapshot>,
): Promise<string> {
	const injector = createAppCoreInjector({
		hostProviders: createTestHostProviders({ snapshot: snap }),
	});
	await runAppInitializers(injector);
	await (
		injector.get(APP_CORE_AUTH_SERVICE) as AuthService
	).whenAuthenticatedReady();
	return renderToStaticMarkup(
		<AppCoreInjectorProvider injector={injector}>
			<ClientSettingsRouteComponent />
		</AppCoreInjectorProvider>,
	);
}

async function renderRoute(options: {
	snapshot: ReturnType<typeof createTestSnapshot>;
	fetchImpl?: typeof fetch;
}): Promise<{ settingsService: SettingsService }> {
	const injector = createAppCoreInjector({
		hostProviders: createTestHostProviders({
			snapshot: options.snapshot,
			fetchImpl: options.fetchImpl,
		}),
	});
	await runAppInitializers(injector);
	await (
		injector.get(APP_CORE_AUTH_SERVICE) as AuthService
	).whenAuthenticatedReady();
	render(
		<Suspense fallback={<div>Loading client settings</div>}>
			<AppCoreInjectorProvider injector={injector}>
				<ClientSettingsRouteComponent />
			</AppCoreInjectorProvider>
		</Suspense>,
	);
	return {
		settingsService: injector.get(APP_CORE_SETTINGS_SERVICE) as SettingsService,
	};
}

describe("ClientSettingsRouteComponent", () => {
	it("renders four named sections", async () => {
		const markup = await renderMarkup(
			createTestSnapshot({
				connectionStatus: ConnectionStatus.Unreachable,
			}),
		);
		expect(markup).toContain("Basic configuration");
		expect(markup).toContain("Server API settings");
		expect(markup).toContain("Session management");
		expect(markup).toContain("Auth source management");
		expect(markup).toContain("Advanced settings");
	});

	it("disables session and source management fieldsets when server is not reachable", async () => {
		const markup = await renderMarkup(
			createTestSnapshot({ connectionStatus: ConnectionStatus.Unreachable }),
		);
		expect(markup).toContain(
			'<fieldset aria-label="Session switcher" class="space-y-2" disabled="">',
		);
		expect(markup).toContain(
			'<fieldset aria-label="Enabled auth sources" class="space-y-2" disabled="">',
		);
		expect(markup).toContain(
			"Check the server connection to enable session controls",
		);
		expect(markup).toContain(
			"Check the server connection to manage auth sources",
		);
	});

	it("renders empty session state when no source is selected", async () => {
		const markup = await renderMarkup(
			createTestSnapshot({
				connectionStatus: ConnectionStatus.Unreachable,
			}),
		);
		expect(markup).toContain("No current selected session.");
	});

	it("shows the active session line when authenticated", async () => {
		const markup = await renderMarkup(
			createTestSnapshot({
				connectionStatus: ConnectionStatus.Reachable,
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
				sessions: {
					default: {
						source: "default",
						displayName: "Default",
						status: AuthSourceSessionStatus.Authenticated,
						subject: "user-1",
						message: null,
						authorizationHeader: "Bearer token-1",
					},
				},
			}),
		);
		expect(markup).toContain("Default (default) - subject user-1");
	});

	it("hides stale auth source warning when server is unreachable or meta is missing", async () => {
		const markup = await renderMarkup(
			createTestSnapshot({
				connectionStatus: ConnectionStatus.Unreachable,
				meta: null,
				settings: {
					...defaultClientSettings("http://127.0.0.1:7800"),
					enabledAuthSources: ["unknown-source"],
					selectedAuthSource: "unknown-source",
				},
			}),
		);
		expect(markup).not.toContain('data-section="stale-auth-sources"');
	});

	it("renders stale auth source warning only when server reachable + meta loaded + source missing", async () => {
		const markup = await renderMarkup(
			createTestSnapshot({
				connectionStatus: ConnectionStatus.Reachable,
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
				settings: {
					...defaultClientSettings("http://127.0.0.1:7800"),
					enabledAuthSources: ["default", "ghost-source"],
					selectedAuthSource: "default",
				},
			}),
		);
		expect(markup).toContain('data-section="stale-auth-sources"');
		expect(markup).toContain("ghost-source");
	});

	it("saves auth source changes without probing an unchecked dirty API base draft", async () => {
		const fetchImpl = vi.fn(
			(async () =>
				new Response(
					JSON.stringify({
						service: "amagi-api-server",
						defaultOidcSource: "default",
						oidcSources: [
							{
								source: "default",
								displayName: "Default",
								type: "oidc-token-set",
								loginPath: "/api/auth/start/default",
								configProjectionPath: "/api/auth/projection/default",
							},
							{
								source: "secondary",
								displayName: "Secondary",
								type: "oidc-token-set",
								loginPath: "/api/auth/start/secondary",
								configProjectionPath: "/api/auth/projection/secondary",
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				)) as typeof fetch,
		);
		const { settingsService } = await renderRoute({
			snapshot: createTestSnapshot({
				connectionStatus: ConnectionStatus.Reachable,
				meta: {
					service: "amagi-api-server",
					defaultOidcSource: "default",
					oidcSources: [
						{
							source: "default",
							displayName: "Default",
							type: "oidc-token-set",
							loginPath: "/api/auth/start/default",
							configProjectionPath: "/api/auth/projection/default",
						},
						{
							source: "secondary",
							displayName: "Secondary",
							type: "oidc-token-set",
							loginPath: "/api/auth/start/secondary",
							configProjectionPath: "/api/auth/projection/secondary",
						},
					],
				},
			}),
			fetchImpl,
		});
		fetchImpl.mockClear();

		fireEvent.change(await screen.findByLabelText("API base URL"), {
			target: { value: "http://127.0.0.1:7999" },
		});
		fireEvent.click(screen.getByLabelText("Enable Secondary"));
		fireEvent.click(screen.getByRole("button", { name: "Save auth sources" }));

		const savedSettings = await firstValueFrom(
			settingsService.settings$.pipe(
				filter((settings) => settings.enabledAuthSources.includes("secondary")),
				take(1),
			),
		);

		expect(savedSettings.enabledAuthSources).toEqual(["default", "secondary"]);
		expect(savedSettings.apiBaseUrl).toBe("http://127.0.0.1:7800");
		expect(fetchImpl).not.toHaveBeenCalled();
	});
});
