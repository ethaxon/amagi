import { expect, test } from "@playwright/test";

const dashboardClientSettingsStorageKey = "amagi.client.settings";

test("unauthenticated dashboard keeps welcome/settings public and persists ClientSettingsV1", async ({
	page,
}) => {
	await page.goto("/welcome");
	await page.waitForURL("**/welcome");
	await expect(
		page.getByRole("heading", { name: "Get this client ready" }),
	).toBeVisible();
	await expect(page.getByRole("link", { name: "Welcome" })).toBeVisible();
	await expect(page.getByRole("link", { name: /Libraries/u })).toHaveCount(0);
	await expect(page.getByRole("link", { name: /Sync/u })).toHaveCount(0);

	await page
		.getByRole("link", { exact: true, name: "Client Settings" })
		.first()
		.click();
	await page.waitForURL("**/client-settings");
	await expect(
		page.getByRole("heading", { name: "Configure the local client" }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Server API settings" }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Session management" }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Auth source management" }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Check connection" }),
	).toBeVisible();

	await page
		.getByRole("textbox", { name: /API base URL/i })
		.fill("http://localhost:7800");
	await page.getByRole("button", { name: "Check connection" }).click();
	await page.getByRole("button", { name: "Apply endpoint" }).click();
	await expect
		.poll(() =>
			page.evaluate((key) => {
				const raw = globalThis.localStorage.getItem(key);
				return raw ? JSON.parse(raw) : null;
			}, dashboardClientSettingsStorageKey),
		)
		.toEqual({
			apiBaseUrl: "http://localhost:7800/",
			enabledAuthSources: [],
			selectedAuthSource: null,
			logLevel: "info",
		});
	await expect(page.getByRole("link", { name: /Libraries/u })).toHaveCount(0);
	await expect(page.getByRole("link", { name: /Sync/u })).toHaveCount(0);
});

test("protected dashboard routes redirect unconfigured clients to settings", async ({
	page,
}) => {
	await page.goto("/sync");
	await page.waitForURL("**/client-settings");
	await expect(
		page.getByRole("heading", { name: "Configure the local client" }),
	).toBeVisible();
	await expect(page.getByRole("link", { name: /Libraries/u })).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Welcome" })).toBeVisible();
});
