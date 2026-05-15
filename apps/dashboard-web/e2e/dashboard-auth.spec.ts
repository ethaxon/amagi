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
			dashboardApiRequests.push(url.pathname);
		}
	});

	await page.goto("/");
	await expect(
		page.getByRole("heading", { name: "Sync Profiles" }),
	).toBeVisible();
	await expect(
		page.getByText("Sign in with Dex amagi/amagi to call Dashboard APIs."),
	).toBeVisible();
	expect(dashboardApiRequests).toEqual([]);

	await page.getByRole("button", { name: "Login" }).click();
	await page.waitForURL(/localhost:5556/u);
	await fillDexLogin(page);
	await page.waitForURL("**/");
	await expect(
		page.getByText("Authenticated via backend-oidc token-set."),
	).toBeVisible();

	await page.getByRole("button", { name: "Load Profiles" }).click();
	await expect(page.getByText(/Loaded \d+ sync profile\(s\)\./u)).toBeVisible();
	expect(dashboardApiRequests).toContain("/api/v1/dashboard/sync-profiles");

	await page.getByRole("button", { name: "Create Demo Library" }).click();
	await expect(
		page.getByText(
			/Created normal library Default\. Return to the extension and run Preview Manual Sync again\./u,
		),
	).toBeVisible();
	expect(dashboardApiRequests).toContain("/api/v1/dashboard/libraries");
});

async function fillDexLogin(page: Page) {
	await page.locator("input").nth(0).fill(dexUsername);
	await page.locator("input").nth(1).fill(dexPassword);
	await page.getByRole("button", { name: /login|sign in/iu }).click();
}
