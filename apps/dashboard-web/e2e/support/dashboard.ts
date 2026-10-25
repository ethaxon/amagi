import { expect, type Page } from "@playwright/test";
import { apiBaseUrl, dexPassword, dexUsername } from "./constants.ts";

export async function signIn(page: Page, origin: string) {
	await page.addInitScript(
		({ origin, endpoint }) => {
			if (
				location.origin === origin &&
				!localStorage.getItem("amagi.client.settings")
			) {
				localStorage.setItem(
					"amagi.client.settings",
					JSON.stringify({
						apiBaseUrl: endpoint,
						selectedAuthSource: "default",
						enabledAuthSources: ["default"],
						logLevel: "info",
					}),
				);
			}
		},
		{ origin, endpoint: apiBaseUrl },
	);
	await page.goto("/welcome");
	await page.getByRole("button", { name: /^Continue with/u }).click();
	await expect(page).toHaveURL(/localhost:5556/u);
	await page.locator('input[name="login"]').fill(dexUsername);
	await page.locator('input[name="password"]').fill(dexPassword);
	await page.getByRole("button", { name: /login|sign in/iu }).click();
	await expect(page).toHaveURL(/\/libraries/u);
	await expect(
		page.getByRole("heading", { level: 1, name: "Libraries" }),
	).toBeVisible();
}

export async function createLibrary(page: Page, name: string): Promise<void> {
	// A fresh account gets the form inline; otherwise it opens from the toolbar.
	const nameField = page.getByRole("textbox", { name: "Library name" });
	await expect(
		nameField.or(page.getByRole("tree", { name: "Folders" })),
	).toBeVisible();
	if (!(await nameField.isVisible())) {
		await page.getByRole("button", { name: "New library" }).click();
	}
	await nameField.fill(name);
	await page.getByRole("button", { name: "Create library" }).click();
	await expect(page.getByText(`Created library ${name}.`)).toBeVisible();
}
