import { expect, test } from "./fixtures";

type ExtensionPageChrome = {
	runtime: {
		sendMessage(message: { type: string }): Promise<unknown>;
	};
};

test("shares popup settings with options and reaches the MV3 background worker", async ({
	context,
	extensionId,
}) => {
	await context.route("http://localhost:7801/api/v1/client/meta", (route) =>
		route.fulfill({
			json: {
				service: "amagi",
				defaultOidcSource: "default",
				oidcSources: [
					{
						source: "default",
						displayName: "Default",
						type: "oidc-token-set",
						loginPath: "/start",
						configProjectionPath: "/config",
					},
				],
			},
		}),
	);
	const popupPage = await context.newPage();
	await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
	await popupPage
		.getByRole("textbox", { name: /API base URL/i })
		.fill("http://localhost:7801");
	await popupPage.getByRole("button", { name: "Check connection" }).click();
	await popupPage.getByRole("button", { name: "Apply endpoint" }).click();
	await popupPage.getByRole("link", { exact: true, name: "Welcome" }).click();
	const opening = context.waitForEvent("page");
	await popupPage.getByRole("button", { name: "Open in full page" }).click();
	const optionsPage = await opening;
	await optionsPage.waitForURL(
		`chrome-extension://${extensionId}/options.html?route=%2Fwelcome`,
	);
	await optionsPage
		.getByRole("link", { exact: true, name: "Client Settings" })
		.first()
		.click();
	await expect(
		optionsPage.getByRole("textbox", { name: /API base URL/i }),
	).toHaveValue("http://localhost:7801/");

	const sidepanelPage = await context.newPage();
	await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);
	await expect(
		sidepanelPage
			.getByText("Side panel", { exact: true })
			.filter({ visible: true }),
	).toBeVisible();

	const response = await optionsPage.evaluate(() =>
		(
			Reflect.get(globalThis, "chrome") as ExtensionPageChrome
		).runtime.sendMessage({ type: "amagi.sync.status" }),
	);
	expect(response).toEqual({
		status: "idle",
		message: "local bookmark sync is idle",
	});
});

test("popup login opens a new tab and restores the options callback session", async ({
	context,
	extensionId,
}) => {
	const endpoint = "http://localhost:7801";
	await context.route(`${endpoint}/api/v1/client/meta`, (route) =>
		route.fulfill({
			json: {
				service: "amagi",
				defaultOidcSource: "work",
				oidcSources: [
					{
						source: "work",
						displayName: "Work",
						type: "oidc-token-set",
						loginPath: "/api/v1/auth/token-set/oidc/source/work/start",
						configProjectionPath:
							"/api/v1/auth/token-set/oidc/source/work/config",
					},
				],
			},
		}),
	);
	await context.route(
		`${endpoint}/api/v1/auth/token-set/oidc/source/work/start*`,
		(route) =>
			route.fulfill({
				status: 200,
				contentType: "text/html",
				body: "<!doctype html><html><body><h1>OIDC Login</h1></body></html>",
			}),
	);

	const base = `chrome-extension://${extensionId}`;
	const popup = await context.newPage();
	await popup.goto(`${base}/popup.html`);
	await popup.evaluate(async (apiBaseUrl) => {
		const chrome = Reflect.get(globalThis, "chrome");
		await chrome.storage.local.set({
			"amagi.client.settings": {
				apiBaseUrl,
				enabledAuthSources: ["work"],
				selectedAuthSource: "work",
				logLevel: "info",
			},
		});
	}, endpoint);
	await popup.reload();
	await expect(
		popup.getByRole("button", { name: "Continue with Work" }),
	).toBeVisible();

	const newTabPromise = context.waitForEvent("page");
	await popup.getByRole("button", { name: "Continue with Work" }).click();
	const authTab = await newTabPromise;
	await authTab.waitForURL(
		`${endpoint}/api/v1/auth/token-set/oidc/source/work/start*`,
	);
	const authUrl = new URL(authTab.url());
	const callback = authUrl.searchParams.get("post_auth_redirect_uri");
	expect(callback).toBe(`${base}/options.html`);
	expect(authUrl.searchParams.get("callback_routing_key")).toBe("work");
	expect(popup.url()).toBe(`${base}/popup.html`);
	await authTab.goto(
		`${callback}#securitydept=v1&kind=token_set_backend_oidc_callback&callback_routing_key=work&access_token=test-at&id_token=test-id`,
	);
	await expect(authTab).toHaveURL(`${base}/options.html`);
	await expect(
		authTab.getByRole("link", { name: "Libraries", exact: true }),
	).toBeVisible();
	await popup.reload();
	await expect(
		popup.getByRole("link", { name: "Libraries", exact: true }),
	).toBeVisible();
});

test("popup keeps its bottom tabs pinned while scrolling", async ({
	context,
	extensionId,
}) => {
	const base = `chrome-extension://${extensionId}`;
	const popup = await context.newPage();
	await popup.setViewportSize({ width: 400, height: 600 });

	await popup.goto(`${base}/popup.html`);
	await expect(
		popup.getByRole("heading", { level: 1, name: "Client Settings" }),
	).toBeVisible();

	const tabs = popup.locator(".app-tabs");
	await expect(tabs).toBeVisible();
	const distanceFromBottom = () =>
		tabs.evaluate((element) =>
			Math.abs(element.getBoundingClientRect().bottom - window.innerHeight),
		);
	expect(await distanceFromBottom()).toBeLessThanOrEqual(2);

	const scrollPane = popup.locator(".page > div").first();
	await scrollPane.hover();
	await popup.mouse.wheel(0, 1200);
	await expect
		.poll(() => scrollPane.evaluate((pane) => pane.scrollTop))
		.toBeGreaterThan(0);
	expect(await popup.evaluate(() => window.scrollY)).toBe(0);
	expect(await distanceFromBottom()).toBeLessThanOrEqual(2);
});
