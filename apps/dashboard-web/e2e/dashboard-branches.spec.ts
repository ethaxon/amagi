import { expect, test } from "@playwright/test";

const dashboardClientSettingsStorageKey = "amagi.dashboard.client-settings";

test("unauthenticated dashboard keeps welcome/settings public and persists ClientSettingsV1", async ({
	page,
}) => {
	await page.goto("/");
	await page.waitForURL("**/welcome");
	await expect(
		page.getByRole("heading", { name: "Get this client ready" }),
	).toBeVisible();
	await expect(
		page.getByText(
			"The shared app core now decides what the user can see before sign-in.",
		),
	).toBeVisible();
	await expect(page.getByRole("link", { name: "Welcome" })).toBeVisible();
	await expect(page.getByRole("link", { name: /Libraries/u })).toHaveCount(0);
	await expect(page.getByRole("link", { name: /Sync/u })).toHaveCount(0);

	await page.getByRole("link", { name: "Open client settings" }).click();
	await page.waitForURL("**/client-settings");
	await expect(
		page.getByRole("heading", { name: "Configure the local client runtime" }),
	).toBeVisible();
	await expect(page.getByText("Connection", { exact: true })).toBeVisible();
	await expect(
		page.getByText("Auth sources and sessions", { exact: true }),
	).toBeVisible();
	await expect(page.getByText("Current session")).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Check connection" }),
	).toBeVisible();

	await page
		.getByRole("textbox", { name: /API base URL/i })
		.fill("http://localhost:7800");
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect
		.poll(() =>
			page.evaluate((key) => {
				const raw = globalThis.localStorage.getItem(key);
				return raw ? JSON.parse(raw) : null;
			}, dashboardClientSettingsStorageKey),
		)
		.toEqual({
			version: 1,
			settings: {
				apiBaseUrl: "http://localhost:7800",
				enabledAuthSources: ["default"],
				selectedAuthSource: "default",
				logLevel: "info",
			},
		});
	await expect(page.getByRole("link", { name: /Libraries/u })).toHaveCount(0);
	await expect(page.getByRole("link", { name: /Sync/u })).toHaveCount(0);
});

test("protected dashboard routes redirect back to welcome until login", async ({
	page,
}) => {
	await page.goto("/sync");
	await page.waitForURL("**/welcome");
	await expect(
		page.getByRole("heading", { name: "Get this client ready" }),
	).toBeVisible();
	await expect(page.getByRole("link", { name: /Libraries/u })).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Welcome" })).toBeVisible();
});
