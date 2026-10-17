// @vitest-environment happy-dom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import type { JSX } from "@solidjs/web";
import { filter, firstValueFrom, take } from "rxjs";
import { Loading, omit } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { AppServicesProvider, createAppContainer } from "../infra/app";
import { ConnectionStatus } from "../infra/endpoints";
import type { EndpointsService } from "../infra/endpoints/service";
import { defaultClientSettings } from "../infra/settings";
import type { SettingsService } from "../infra/settings/service";
import { ClientSettingsRouteComponent } from "../routes/client-settings";
import { createTestSnapshot, testHostOptions } from "./host-fixtures";

const { toastMock } = vi.hoisted(() => ({
	toastMock: {
		success: vi.fn(),
		info: vi.fn(),
		warning: vi.fn(),
		error: vi.fn(),
		loading: vi.fn(),
		dismiss: vi.fn(),
	},
}));

vi.mock("solid-sonner", () => ({
	toast: toastMock,
}));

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
}));

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

async function renderMarkup(
	snap: ReturnType<typeof createTestSnapshot>,
): Promise<string> {
	const appContainer = createAppContainer({
		...testHostOptions({ snapshot: snap }),
	});
	onTestFinished(() => appContainer.dispose());
	const services = await appContainer.ready;
	await services.auth.whenAuthenticatedReady();
	const { container } = render(() => (
		<AppServicesProvider services={services}>
			<ClientSettingsRouteComponent />
		</AppServicesProvider>
	));
	return container.innerHTML;
}

async function renderRoute(options: {
	snapshot: ReturnType<typeof createTestSnapshot>;
	fetchImpl?: typeof fetch;
}): Promise<{
	endpointsService: EndpointsService;
	settingsService: SettingsService;
}> {
	const appContainer = createAppContainer({
		...testHostOptions({
			snapshot: options.snapshot,
			fetchImpl: options.fetchImpl,
		}),
	});
	onTestFinished(() => appContainer.dispose());
	const services = await appContainer.ready;
	await services.auth.whenAuthenticatedReady();
	render(() => (
		<Loading fallback={<div>Loading client settings</div>}>
			<AppServicesProvider services={services}>
				<ClientSettingsRouteComponent />
			</AppServicesProvider>
		</Loading>
	));
	return {
		endpointsService: services.endpoints,
		settingsService: services.settings,
	};
}

function createMetaFetchResponse(service = "amagi-api-server"): Response {
	return new Response(
		JSON.stringify({
			service,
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
		}),
		{ status: 200, headers: { "content-type": "application/json" } },
	);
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
						subject: "user-1",
						authorizationHeader: "Bearer token-1",
						syncSettled: true,
						syncInFlight: false,
						loginInFlight: false,
						lastSyncError: null,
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

		fireEvent.input(await screen.findByLabelText("API base URL"), {
			target: { value: "http://127.0.0.1:7999" },
		});
		fireEvent.click(screen.getByLabelText("Enable Secondary"));
		await waitFor(() => {
			expect(
				screen
					.getByRole("button", { name: "Save auth sources" })
					.hasAttribute("disabled"),
			).toBe(false);
		});
		fireEvent.click(screen.getByRole("button", { name: "Save auth sources" }));

		const savedSettings = await firstValueFrom(
			settingsService.settings$.pipe(
				filter((settings) => settings.enabledAuthSources.includes("secondary")),
				take(1),
			),
		);

		expect(savedSettings.enabledAuthSources).toEqual(["default", "secondary"]);
		expect(savedSettings.apiBaseUrl).toBe("http://127.0.0.1:7800/");
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("shows a toast and keeps apply disabled after a failed connection probe", async () => {
		const fetchImpl = vi.fn((async () => {
			throw new TypeError("Failed to fetch");
		}) as typeof fetch);
		const { settingsService } = await renderRoute({
			snapshot: createTestSnapshot(),
			fetchImpl,
		});

		fireEvent.input(await screen.findByLabelText("API base URL"), {
			target: { value: "http://127.0.0.1:7999" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Check connection" }));

		await waitFor(() => {
			expect(toastMock.error).toHaveBeenCalledWith(
				"Connection check failed",
				expect.objectContaining({
					description: expect.stringContaining(
						"Unable to reach http://127.0.0.1:7999/api/client/meta: network error",
					),
				}),
			);
		});

		expect(
			screen
				.getByRole("button", { name: "Apply endpoint" })
				.hasAttribute("disabled"),
		).toBe(true);
		expect(
			await firstValueFrom(settingsService.settings$.pipe(take(1))),
		).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7800/",
		});
	});

	it("commits a successfully probed endpoint and shows a success toast", async () => {
		const fetchImpl = vi.fn((async () =>
			createMetaFetchResponse()) as typeof fetch);
		const { endpointsService, settingsService } = await renderRoute({
			snapshot: createTestSnapshot(),
			fetchImpl,
		});

		fireEvent.input(await screen.findByLabelText("API base URL"), {
			target: { value: "http://127.0.0.1:7999" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Check connection" }));

		await waitFor(() => {
			expect(
				screen
					.getByRole("button", { name: "Apply endpoint" })
					.hasAttribute("disabled"),
			).toBe(false);
		});

		fireEvent.click(screen.getByRole("button", { name: "Apply endpoint" }));

		await waitFor(() => {
			expect(toastMock.success).toHaveBeenCalledWith(
				"Server API settings applied",
				expect.objectContaining({
					description: "Using http://127.0.0.1:7999/",
				}),
			);
		});

		expect(
			await firstValueFrom(
				settingsService.settings$.pipe(
					filter(
						(settings) => settings.apiBaseUrl === "http://127.0.0.1:7999/",
					),
					take(1),
				),
			),
		).toMatchObject({
			apiBaseUrl: "http://127.0.0.1:7999/",
		});
		expect(
			await firstValueFrom(
				endpointsService.snapshot$.pipe(
					filter(
						(snapshot) => snapshot.apiBaseUrl === "http://127.0.0.1:7999/",
					),
					take(1),
				),
			),
		).toMatchObject({
			connectionStatus: ConnectionStatus.Reachable,
		});
	});
});
