import type { AnchorHTMLAttributes, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
	AppCoreInjectorProvider,
	createAppCoreInjector,
	runAppInitializers,
} from "../infra/app";
import {
	AuthSourceSessionStatus,
	ConnectionStatus,
	defaultClientSettings,
} from "../infra/auth";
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

async function render(
	snap: ReturnType<typeof createTestSnapshot>,
): Promise<string> {
	const injector = createAppCoreInjector({
		hostProviders: createTestHostProviders({ snapshot: snap }),
	});
	await runAppInitializers(injector);
	return renderToStaticMarkup(
		<AppCoreInjectorProvider injector={injector}>
			<ClientSettingsRouteComponent />
		</AppCoreInjectorProvider>,
	);
}

describe("ClientSettingsRouteComponent", () => {
	it("renders four named sections", async () => {
		const markup = await render(createTestSnapshot());
		expect(markup).toContain("Basic configuration");
		expect(markup).toContain("Server API settings");
		expect(markup).toContain("Session management");
		expect(markup).toContain("Auth source management");
		expect(markup).toContain("Advanced settings");
	});

	it("disables session and source management fieldsets when server is not reachable", async () => {
		const markup = await render(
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
		const markup = await render(createTestSnapshot());
		expect(markup).toContain("No current selected session.");
	});

	it("shows the active session line when authenticated", async () => {
		const markup = await render(
			createTestSnapshot({
				connectionStatus: ConnectionStatus.Reachable,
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
		const markup = await render(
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
		const markup = await render(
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
});
