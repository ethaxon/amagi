import { expect, type Page, test } from "@playwright/test";

import {
	apiBaseUrl,
	dashboardBaseUrl,
	dexPassword,
	dexUsername,
} from "./support/constants";

test.describe.configure({ mode: "serial" });

test("Dex login enables Dashboard API calls and explicit demo library creation", async ({
	page,
}) => {
	const dashboardApiRequests: string[] = [];
	const successfulLibraryCalls: string[] = [];
	page.on("response", (response) => {
		if (
			new URL(response.url()).pathname === "/api/v1/dashboard/libraries" &&
			response.ok()
		) {
			successfulLibraryCalls.push(response.request().method());
		}
	});
	page.on("request", (request) => {
		const url = new URL(request.url());
		if (url.pathname.startsWith("/api/v1/dashboard/")) {
			dashboardApiRequests.push(`${request.method()} ${url.pathname}`);
		}
	});

	await page.addInitScript(
		({ origin, endpoint }) => {
			if (location.origin === origin)
				localStorage.setItem(
					"amagi.client.settings",
					JSON.stringify({
						apiBaseUrl: endpoint,
						selectedAuthSource: "default",
						enabledAuthSources: ["default"],
						logLevel: "info",
					}),
				);
		},
		{ origin: dashboardBaseUrl, endpoint: apiBaseUrl },
	);
	await page.goto("/welcome");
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
	await expect.poll(() => successfulLibraryCalls).toContain("GET");

	const libraryName = `Playwright ${Date.now()}`;
	await page.getByRole("textbox", { name: "New library" }).fill(libraryName);
	await page.getByRole("button", { name: "Create normal library" }).click();
	await expect(
		page.getByText(`Created normal library ${libraryName}.`),
	).toBeVisible();
	await expect.poll(() => successfulLibraryCalls).toContain("POST");
});

async function fillDexLogin(page: Page) {
	await page.locator("input").nth(0).fill(dexUsername);
	await page.locator("input").nth(1).fill(dexPassword);
	await page.getByRole("button", { name: /login|sign in/iu }).click();
}
