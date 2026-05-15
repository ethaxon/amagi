import { expect, type Page, type Route, test } from "@playwright/test";

const dashboardConnectionStorageKey = "amagi.dashboard.dev.connection";

test("dev fallback API branches show loading, empty, error, and create-library failure states", async ({
	page,
}) => {
	await installDevBearerFallback(page);

	let releaseProfiles: (() => void) | undefined;
	const profilesGate = new Promise<void>((resolve) => {
		releaseProfiles = resolve;
	});
	await page.route("**/api/v1/dashboard/sync-profiles", async (route) => {
		await profilesGate;
		await fulfillJson(route, []);
	});

	await page.route("**/api/v1/dashboard/libraries", async (route) => {
		await fulfillJson(
			route,
			{
				code: "library_create_failed",
				message: "normal library creation failed",
				source: null,
			},
			500,
		);
	});

	await page.goto("/");
	await expect(
		page.getByText(
			"Not signed in. Advanced dev bearer fallback is configured for debugging.",
		),
	).toBeVisible();

	await page.getByRole("button", { name: "Load Profiles" }).click();
	await expect(page.getByRole("button", { name: "Loading..." })).toBeVisible();
	releaseProfiles?.();
	await expect(page.getByText("Loaded 0 sync profile(s).")).toBeVisible();
	await expect(page.getByText("No Selection")).toBeVisible();

	await page.getByRole("button", { name: "Create Demo Library" }).click();
	await expect(page.getByText("API Error")).toBeVisible();
	await expect(
		page.getByText("library_create_failed", { exact: true }),
	).toBeVisible();
	await expect(
		page.getByText("normal library creation failed", { exact: true }),
	).toBeVisible();
});

test("route-mocked sync management UI covers profile target and rule edits", async ({
	page,
}) => {
	await installDevBearerFallback(page);

	let profile = createProfileView({
		id: "profile-1",
		name: "Desktop Browsers",
		targets: [],
		rules: [],
	});
	const createdProfile = createProfileView({
		id: "profile-2",
		name: "Managed Browsers",
		targets: [],
		rules: [],
	});

	await page.route("**/api/v1/dashboard/sync-profiles/**", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.pathname.endsWith("/targets/target-1")) {
			profile = { ...profile, targets: [] };
			await fulfillJson(route, profile);
			return;
		}
		if (url.pathname.endsWith("/targets") && request.method() === "POST") {
			profile = {
				...profile,
				targets: [
					{
						id: "target-1",
						platform: "macos",
						deviceType: "desktop",
						deviceId: "device-1",
						browserFamily: "chromium",
						browserClientId: "client-1",
					},
				],
			};
			await fulfillJson(route, profile);
			return;
		}
		if (url.pathname.endsWith("/rules/rule-1")) {
			profile = { ...profile, rules: [] };
			await fulfillJson(route, profile);
			return;
		}
		if (url.pathname.endsWith("/rules") && request.method() === "POST") {
			profile = {
				...profile,
				rules: [
					{
						id: "rule-1",
						ruleOrder: 10,
						action: "include",
						matcherType: "tag",
						matcherValue: "Bookmarks Bar",
						options: {},
					},
				],
			};
			await fulfillJson(route, profile);
			return;
		}
		if (request.method() === "PATCH") {
			profile = { ...profile, name: "Desktop Browsers Saved" };
			await fulfillJson(route, profile);
			return;
		}
		await route.fallback();
	});

	await page.route("**/api/v1/dashboard/sync-profiles", async (route) => {
		const request = route.request();
		if (request.method() === "GET") {
			await fulfillJson(route, [profile]);
			return;
		}
		if (request.method() === "POST") {
			await fulfillJson(route, createdProfile, 201);
			return;
		}
		await route.fallback();
	});

	await page.goto("/");
	await page.getByRole("button", { name: "Load Profiles" }).click();
	await expect(page.getByText("Loaded 1 sync profile(s).")).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Desktop Browsers" }),
	).toBeVisible();
	await expect(page.getByText("Targets: 0")).toBeVisible();
	await expect(page.getByText("Rules: 0")).toBeVisible();

	await page.getByRole("button", { name: "Create Manual Profile" }).click();
	await expect(
		page.getByRole("button", { name: "Managed Browsers" }),
	).toBeVisible();
	await expect(
		page.getByText("Created profile Managed Browsers."),
	).toBeVisible();

	await page.getByRole("button", { name: "Desktop Browsers" }).click();
	const detailPanel = page
		.locator("section")
		.filter({ hasText: "Profile Detail" });
	await detailPanel.getByLabel("Name").fill("Desktop Browsers Saved");
	await page.getByRole("button", { name: "Save Profile" }).click();
	await expect(
		page.getByText("Saved profile Desktop Browsers Saved."),
	).toBeVisible();

	await page.getByPlaceholder("platform").fill("macos");
	await page.getByPlaceholder("deviceType").fill("desktop");
	await page.getByPlaceholder("deviceId").fill("device-1");
	await page.getByPlaceholder("browserFamily").fill("chromium");
	await page.getByPlaceholder("browserClientId").fill("client-1");
	await page.getByRole("button", { name: "Add Target" }).click();
	await expect(
		page.getByText("Added target selector to Desktop Browsers Saved."),
	).toBeVisible();
	await expect(page.getByText("Targets: 1")).toBeVisible();
	await page
		.locator("tr")
		.filter({ hasText: "macos" })
		.getByRole("button", { name: "Delete" })
		.click();
	await expect(
		page.getByText("Removed target selector from Desktop Browsers Saved."),
	).toBeVisible();
	await expect(page.getByText("Targets: 0")).toBeVisible();

	await page.getByPlaceholder("matcherValue").fill("Bookmarks Bar");
	await page.getByRole("button", { name: "Add Rule" }).click();
	await expect(
		page.getByText("Added rule to Desktop Browsers Saved."),
	).toBeVisible();
	await expect(page.getByText("Rules: 1")).toBeVisible();
	await page
		.locator("section")
		.filter({ hasText: "Rules" })
		.getByRole("button", { name: "Delete" })
		.click();
	await expect(page.getByText("Removed rule rule-1.")).toBeVisible();
	await expect(page.getByText("Rules: 0")).toBeVisible();
});

async function installDevBearerFallback(page: Page) {
	await page.addInitScript(
		({ key }) => {
			globalThis.localStorage.setItem(
				key,
				JSON.stringify({
					apiBaseUrl: "http://127.0.0.1:7800",
					oidcSource: "default",
					devBearerToken: "dev-token",
				}),
			);
		},
		{ key: dashboardConnectionStorageKey },
	);
}

async function fulfillJson(route: Route, body: unknown, status = 200) {
	await route.fulfill({
		status,
		contentType: "application/json",
		body: JSON.stringify(body),
	});
}

function createProfileView(options: {
	id: string;
	name: string;
	targets: unknown[];
	rules: unknown[];
}) {
	return {
		id: options.id,
		name: options.name,
		mode: "manual",
		defaultDirection: "bidirectional",
		conflictPolicy: "manual",
		enabled: true,
		targets: options.targets,
		rules: options.rules,
	};
}
