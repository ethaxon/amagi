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
import { AppServicesProvider, createAppContainer } from "../app";
import { ClientSettingsRouteComponent } from "../routes/client-settings/-client-settings-route";
import { ConnectionStatus } from "../server-connection";
import type { ServerConnectionService } from "../server-connection/service";
import { defaultClientSettings } from "../settings";
import type { SettingsService } from "../settings/service";
import { createTestSnapshot, testHostLayer } from "../testing/host.fixture";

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
	hostConfig?: { captureUrl: string },
): Promise<string> {
	const appContainer = createAppContainer(
		testHostLayer({ snapshot: snap, hostConfig }),
	);
	onTestFinished(() => appContainer[Symbol.asyncDispose]());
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
	requestOriginPermission?: (origin: string) => Promise<boolean>;
}): Promise<{
	serverConnectionService: ServerConnectionService;
	settingsService: SettingsService;
}> {
	const appContainer = createAppContainer(
		testHostLayer({
			snapshot: options.snapshot,
			fetchImpl: options.fetchImpl,
			requestOriginPermission: options.requestOriginPermission,
		}),
	);
	onTestFinished(() => appContainer[Symbol.asyncDispose]());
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
		serverConnectionService: services.serverConnection,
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
					loginPath: "/api/v1/auth/start/default",
					configProjectionPath: "/api/v1/auth/projection/default",
				},
			],
		}),
		{ status: 200, headers: { "content-type": "application/json" } },
	);
}

describe("ClientSettingsRouteComponent", () => {
	it("offers a bookmarklet only where the host has a web address", async () => {
		const snapshot = createTestSnapshot();
		expect(await renderMarkup(snapshot)).not.toContain("Bookmarklet");
		cleanup();
		const markup = await renderMarkup(snapshot, {
			captureUrl: "https://amagi.example/capture",
		});
		expect(markup).toContain("Copy bookmarklet");
		const field =
			screen.getByLabelText<HTMLTextAreaElement>("Bookmark address");
		expect(field.value).toMatch(/^javascript:/);
		const script = decodeURIComponent(field.value.slice("javascript:".length));
		const open = vi.fn();
		new Function("open", "location", "document", "getSelection", `${script}`)(
			open,
			{ href: "https://a.example/?q=1&r=2" },
			{ title: "A & B" },
			() => "chosen words",
		);
		const [opened] = open.mock.calls[0] as [string];
		const url = new URL(opened);
		expect(url.origin + url.pathname).toBe("https://amagi.example/capture");
		expect(Object.fromEntries(url.searchParams)).toEqual({
			url: "https://a.example/?q=1&r=2",
			title: "A & B",
			text: "chosen words",
		});
		const writeText = vi.fn(async () => {});
		vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
		onTestFinished(() => {
			vi.unstubAllGlobals();
		});
		fireEvent.click(screen.getByRole("button", { name: "Copy bookmarklet" }));
		await waitFor(() => expect(toastMock.success).toHaveBeenCalled());
		expect(writeText).toHaveBeenCalledWith(field.value);
	});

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
		for (const name of ["Session switcher", "Enabled auth sources"]) {
			expect(
				(screen.getByRole("group", { name }) as HTMLFieldSetElement).disabled,
			).toBe(true);
		}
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
							loginPath: "/api/v1/auth/start/default",
							configProjectionPath: "/api/v1/auth/projection/default",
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
							loginPath: "/api/v1/auth/start/default",
							configProjectionPath: "/api/v1/auth/projection/default",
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
								loginPath: "/api/v1/auth/start/default",
								configProjectionPath: "/api/v1/auth/projection/default",
							},
							{
								source: "secondary",
								displayName: "Secondary",
								type: "oidc-token-set",
								loginPath: "/api/v1/auth/start/secondary",
								configProjectionPath: "/api/v1/auth/projection/secondary",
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
							loginPath: "/api/v1/auth/start/default",
							configProjectionPath: "/api/v1/auth/projection/default",
						},
						{
							source: "secondary",
							displayName: "Secondary",
							type: "oidc-token-set",
							loginPath: "/api/v1/auth/start/secondary",
							configProjectionPath: "/api/v1/auth/projection/secondary",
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
						"Unable to reach http://127.0.0.1:7999/api/v1/client/meta: network error",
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
		const { serverConnectionService, settingsService } = await renderRoute({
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
				serverConnectionService.snapshot$.pipe(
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

	it("asks for a self-hosted origin before checking and before applying it", async () => {
		const requestOriginPermission = vi.fn(async () => true);
		const fetchImpl = vi.fn((async () =>
			createMetaFetchResponse()) as typeof fetch);
		await renderRoute({
			snapshot: createTestSnapshot(),
			fetchImpl,
			requestOriginPermission,
		});
		const input = await screen.findByLabelText("API base URL");
		for (const local of ["http://127.0.0.1:7999", "https://localhost:7999"]) {
			fireEvent.input(input, { target: { value: local } });
			fetchImpl.mockClear();
			fireEvent.click(screen.getByRole("button", { name: "Check connection" }));
			await waitFor(() => expect(fetchImpl).toHaveBeenCalled());
			await screen.findByRole("button", { name: "Check connection" });
		}
		expect(requestOriginPermission).not.toHaveBeenCalled();

		fetchImpl.mockClear();
		fireEvent.input(input, {
			target: { value: "https://amagi.example:8443/base" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Check connection" }));
		// Synchronous: browsers only prompt from within the click itself.
		expect(requestOriginPermission.mock.calls).toEqual([
			["https://amagi.example:8443"],
		]);
		await waitFor(() => expect(fetchImpl).toHaveBeenCalled());
		await waitFor(() =>
			expect(
				screen
					.getByRole("button", { name: "Apply endpoint" })
					.hasAttribute("disabled"),
			).toBe(false),
		);
		fireEvent.click(screen.getByRole("button", { name: "Apply endpoint" }));
		expect(requestOriginPermission).toHaveBeenCalledTimes(2);
		await waitFor(() => expect(toastMock.success).toHaveBeenCalled());
	});

	it("neither checks nor applies an origin that was refused", async () => {
		const requestOriginPermission = vi
			.fn<(origin: string) => Promise<boolean>>()
			.mockResolvedValueOnce(false)
			.mockResolvedValueOnce(true)
			.mockRejectedValueOnce(new Error("not from a click"));
		const fetchImpl = vi.fn((async () =>
			createMetaFetchResponse()) as typeof fetch);
		const { settingsService } = await renderRoute({
			snapshot: createTestSnapshot(),
			fetchImpl,
			requestOriginPermission,
		});
		const input = await screen.findByLabelText("API base URL");
		fetchImpl.mockClear();
		fireEvent.input(input, { target: { value: "https://amagi.example" } });
		fireEvent.click(screen.getByRole("button", { name: "Check connection" }));
		expect(
			await screen.findByText(
				/Amagi is not allowed to reach https:\/\/amagi\.example/,
			),
		).toBeTruthy();
		expect(toastMock.error).toHaveBeenCalledWith(
			"Access was not granted",
			expect.anything(),
		);
		expect(fetchImpl).not.toHaveBeenCalled();

		fireEvent.click(
			await screen.findByRole("button", { name: "Check connection" }),
		);
		await waitFor(() =>
			expect(
				screen
					.getByRole("button", { name: "Apply endpoint" })
					.hasAttribute("disabled"),
			).toBe(false),
		);
		fireEvent.click(screen.getByRole("button", { name: "Apply endpoint" }));
		expect(await screen.findByText(/not from a click/)).toBeTruthy();
		expect(toastMock.success).not.toHaveBeenCalled();
		expect(
			await firstValueFrom(settingsService.settings$.pipe(take(1))),
		).toMatchObject({ apiBaseUrl: "http://127.0.0.1:7800/" });
	});
});
