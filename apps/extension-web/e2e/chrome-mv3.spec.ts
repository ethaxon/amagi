import { expect, test } from "./fixtures";

type ExtensionPageChrome = {
	storage: {
		local: {
			get(key: string): Promise<Record<string, unknown>>;
		};
	};
	runtime: {
		sendMessage(message: { type: string }): Promise<unknown>;
	};
};

const extensionConfigStorageKey = "amagi.client.settings";

test("loads the MV3 service worker, popup, options, and background status path", async ({
	context,
	extensionId,
}) => {
	expect(context.serviceWorkers().length).toBeGreaterThanOrEqual(1);

	await context.route("http://localhost:7801/api/client/meta", (route) =>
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
	await expect(
		popupPage.getByText("Amagi Extension Popup", { exact: true }),
	).toBeVisible();
	await expect(
		popupPage.getByRole("heading", {
			level: 1,
			name: "Sync and cloud bookmarks",
		}),
	).toBeVisible();
	await expect(
		popupPage.getByRole("heading", { name: "Configure the local client" }),
	).toBeVisible();
	await expect(
		popupPage.getByRole("link", { exact: true, name: "Welcome" }),
	).toBeVisible();
	await expect(popupPage.getByRole("link", { name: /Libraries/u })).toHaveCount(
		0,
	);
	await expect(popupPage.getByRole("link", { name: /Sync/u })).toHaveCount(0);
	await expect(
		popupPage.getByRole("link", { exact: true, name: "Client Settings" }),
	).toBeVisible();
	await popupPage.getByRole("link", { name: "Welcome", exact: true }).click();
	await popupPage.getByRole("link", { name: "Open client settings" }).click();
	await expect(
		popupPage.getByRole("heading", {
			name: "Configure the local client",
		}),
	).toBeVisible();
	await expect(
		popupPage.getByRole("heading", { name: "Server API settings" }),
	).toBeVisible();
	await expect(
		popupPage.getByRole("heading", { name: "Session management" }),
	).toBeVisible();
	await expect(
		popupPage.getByRole("heading", { name: "Auth source management" }),
	).toBeVisible();
	await expect(popupPage.getByRole("link", { name: /Libraries/u })).toHaveCount(
		0,
	);
	await popupPage
		.getByRole("textbox", { name: /API base URL/i })
		.fill("http://localhost:7801");
	await popupPage.getByRole("button", { name: "Check connection" }).click();
	await popupPage.getByRole("button", { name: "Apply endpoint" }).click();
	await expect
		.poll(() =>
			popupPage.evaluate(
				(key) =>
					(
						Reflect.get(globalThis, "chrome") as ExtensionPageChrome
					).storage.local.get(key),
				extensionConfigStorageKey,
			),
		)
		.toEqual({
			[extensionConfigStorageKey]: {
				apiBaseUrl: "http://localhost:7801/",
				enabledAuthSources: [],
				selectedAuthSource: null,
				logLevel: "info",
			},
		});

	const optionsPage = await context.newPage();
	await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
	await expect(
		optionsPage.getByText("Amagi Extension Options", { exact: true }),
	).toBeVisible();
	await expect(
		optionsPage.getByRole("heading", {
			level: 1,
			name: "Extension workspace",
		}),
	).toBeVisible();
	await expect(
		optionsPage.getByRole("heading", {
			name: "Configure the local client",
		}),
	).toBeVisible();
	await expect(
		optionsPage.getByRole("textbox", { name: /API base URL/i }),
	).toBeVisible();
	await expect(
		optionsPage.getByRole("textbox", { name: /API base URL/i }),
	).toHaveValue("http://localhost:7801/");
	await expect(
		optionsPage.getByRole("heading", { name: "Server API settings" }),
	).toBeVisible();
	await expect(
		optionsPage.getByRole("heading", { name: "Auth source management" }),
	).toBeVisible();
	await expect(
		optionsPage.getByRole("link", { name: /Libraries/u }),
	).toHaveCount(0);

	const sidepanelPage = await context.newPage();
	await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);
	await expect(
		sidepanelPage.getByText("Amagi Extension Side Panel", { exact: true }),
	).toBeVisible();
	await expect(
		sidepanelPage.getByRole("heading", {
			level: 1,
			name: "Extension workspace",
		}),
	).toBeVisible();
	await expect(
		sidepanelPage.getByRole("heading", { name: "Configure the local client" }),
	).toBeVisible();
	await expect(
		sidepanelPage.getByRole("link", { name: /Libraries/u }),
	).toHaveCount(0);
	await sidepanelPage
		.getByRole("link", { exact: true, name: "Client Settings" })
		.click();
	await expect(
		sidepanelPage.getByRole("heading", {
			name: "Configure the local client",
		}),
	).toBeVisible();

	const response = await optionsPage.evaluate(() =>
		(
			Reflect.get(globalThis, "chrome") as ExtensionPageChrome
		).runtime.sendMessage({ type: "amagi.sync.status" }),
	);
	expect(response).toEqual({
		status: "idle",
		message: "manual sync is idle",
		previewSummary: null,
	});
});

test("options consumes a source-keyed callback and popup restores the same session", async ({
	context,
	extensionId,
}) => {
	const endpoint = "http://localhost:7801";
	await context.route(`${endpoint}/api/client/meta`, (route) =>
		route.fulfill({
			json: {
				service: "amagi",
				defaultOidcSource: "work",
				oidcSources: [
					{
						source: "work",
						displayName: "Work",
						type: "oidc-token-set",
						loginPath: "/start",
						configProjectionPath: "/config",
					},
				],
			},
		}),
	);
	const options = await context.newPage();
	const base = `chrome-extension://${extensionId}`;
	await options.goto(`${base}/options.html`);
	await options.evaluate(async (endpoint) => {
		const chrome = Reflect.get(globalThis, "chrome");
		await chrome.storage.local.set({
			"amagi.client.settings": {
				apiBaseUrl: endpoint,
				enabledAuthSources: ["work"],
				selectedAuthSource: "work",
				logLevel: "info",
			},
		});
	}, endpoint);
	await options.close();
	const callback = await context.newPage();
	await callback.goto(
		base +
			"/options.html#securitydept=v1&kind=token_set_backend_oidc_callback&callback_routing_key=work&access_token=test-at&id_token=test-id",
	);
	await expect(callback).toHaveURL(`${base}/options.html`);
	await expect(
		callback.getByRole("link", { name: "Libraries", exact: true }),
	).toBeVisible();
	await callback.close();
	const popup = await context.newPage();
	await popup.goto(`${base}/popup.html`);
	await expect(
		popup.getByRole("link", { name: "Libraries", exact: true }),
	).toBeVisible();
});
