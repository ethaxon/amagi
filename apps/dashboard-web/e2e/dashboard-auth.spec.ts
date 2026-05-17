import { expect, type Page, test } from "@playwright/test";

import { dexPassword, dexUsername } from "./support/constants";

test.describe.configure({ mode: "serial" });

test("Dex login enables Dashboard API calls and explicit demo library creation", async ({
	page,
}) => {
	const dashboardApiRequests: string[] = [];
	page.on("request", (request) => {
		const url = new URL(request.url());
		if (url.pathname.startsWith("/api/v1/dashboard/")) {
			dashboardApiRequests.push(`${request.method()} ${url.pathname}`);
		}
	});

	await page.goto("/");
	await page.waitForURL("**/welcome");
	await expect(
		page.getByRole("heading", { name: "Get this client ready" }),
	).toBeVisible();
	await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
	expect(dashboardApiRequests).toEqual([]);

	await page.getByRole("button", { name: "Continue" }).click();
	await expect(page).toHaveURL(/localhost:5556/u);
	await fillDexLogin(page);
	await expect(page).toHaveURL(/\/libraries/u);
	await expect(
		page.getByRole("heading", { name: "Dashboard library workspace" }),
	).toBeVisible();
	expect(dashboardApiRequests).toContain("GET /api/v1/dashboard/libraries");

	const libraryName = `Playwright ${Date.now()}`;
	await page.getByRole("textbox", { name: "New library" }).fill(libraryName);
	await page.getByRole("button", { name: "Create normal library" }).click();
	await expect(
		page.getByText(`Created normal library ${libraryName}.`),
	).toBeVisible();
	expect(dashboardApiRequests).toContain("POST /api/v1/dashboard/libraries");
});

async function fillDexLogin(page: Page) {
	await page.locator("input").nth(0).fill(dexUsername);
	await page.locator("input").nth(1).fill(dexPassword);
	await page.getByRole("button", { name: /login|sign in/iu }).click();
}
