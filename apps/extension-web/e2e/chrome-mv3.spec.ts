import { expect, test } from "./fixtures";

test("loads the MV3 service worker, popup, options, and background status path", async ({
	context,
	extensionId,
}) => {
	expect(extensionId).toMatch(/^[a-p]{32}$/u);
	expect(context.serviceWorkers().length).toBeGreaterThanOrEqual(1);

	const popupPage = await context.newPage();
	await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
	await expect(popupPage.getByRole("heading", { name: "Amagi" })).toBeVisible();
	await expect(popupPage.getByText("Auth: unauthenticated")).toBeVisible();
	await expect(
		popupPage.getByText(
			"No token-set session is active. Log in from this extension to enable manual sync.",
		),
	).toBeVisible();

	const optionsPage = await context.newPage();
	await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
	await expect(
		optionsPage.getByRole("heading", { name: "Amagi Extension Options" }),
	).toBeVisible();
	await expect(
		optionsPage.getByText("Loaded local extension config."),
	).toBeVisible();
	await expect(optionsPage.getByText("API Base URL")).toBeVisible();
	await expect(optionsPage.getByText("OIDC Source")).toBeVisible();
	await expect(
		optionsPage.getByRole("heading", { name: "Native bookmark transfer" }),
	).toBeVisible();
	await expect(optionsPage.getByText("Browser -> amagi")).toBeVisible();
	await expect(optionsPage.getByText("Amagi -> browser")).toBeVisible();
	await optionsPage.getByRole("button", { name: "Save Options" }).click();
	await expect(
		optionsPage.getByText("Saved local extension config."),
	).toBeVisible();
	await expect
		.poll(() =>
			optionsPage.evaluate(() =>
				globalThis.chrome.storage.local.get("amagi.extension.config"),
			),
		)
		.toEqual({
			"amagi.extension.config": {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
				devBearerToken: "",
			},
		});

	const response = await optionsPage.evaluate(() =>
		globalThis.chrome.runtime.sendMessage({ type: "amagi.sync.status" }),
	);
	expect(response).toEqual({
		status: "idle",
		message: "manual sync is idle",
		previewSummary: null,
	});
});
