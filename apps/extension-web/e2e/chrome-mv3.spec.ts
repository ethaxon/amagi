import { expect, test } from "./fixtures";

type ExtensionPageChrome = {
	storage: {
		local: {
			get(key: string): Promise<Record<string, unknown>>;
		};
	};
	runtime: {
		sendMessage(message: { type: string }): Promise<unknown>;
		getManifest(): {
			side_panel?: {
				default_path?: string;
			};
		};
	};
};

const extensionConfigStorageKey = "amagi.extension.config";

test("loads the MV3 service worker, popup, options, and background status path", async ({
	context,
	extensionId,
}) => {
	expect(extensionId).toMatch(/^[a-p]{32}$/u);
	expect(context.serviceWorkers().length).toBeGreaterThanOrEqual(1);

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
		popupPage.getByRole("heading", { name: "Get this client ready" }),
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
	await popupPage.getByRole("link", { name: "Open client settings" }).click();
	await expect(
		popupPage.getByRole("heading", {
			name: "Configure the local client runtime",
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
	await popupPage.getByRole("button", { name: "Save settings" }).click();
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
				apiBaseUrl: "http://localhost:7801",
				enabledAuthSources: ["default"],
				selectedAuthSource: "default",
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
			name: "Configure the local client runtime",
		}),
	).toBeVisible();
	await expect(
		optionsPage.getByRole("textbox", { name: /API base URL/i }),
	).toBeVisible();
	await expect(
		optionsPage.getByRole("textbox", { name: /API base URL/i }),
	).toHaveValue("http://localhost:7801");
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
		sidepanelPage.getByRole("heading", { name: "Get this client ready" }),
	).toBeVisible();
	await expect(
		sidepanelPage.getByRole("link", { name: /Libraries/u }),
	).toHaveCount(0);
	await sidepanelPage
		.getByRole("link", { exact: true, name: "Client Settings" })
		.click();
	await expect(
		sidepanelPage.getByRole("heading", {
			name: "Configure the local client runtime",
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
	await expect
		.poll(() =>
			optionsPage.evaluate(() =>
				(
					Reflect.get(globalThis, "chrome") as ExtensionPageChrome
				).runtime.getManifest(),
			),
		)
		.toMatchObject({
			side_panel: {
				default_path: "sidepanel.html",
			},
		});
});
