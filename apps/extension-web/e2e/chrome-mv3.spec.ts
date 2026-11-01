import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures";

type ExtensionPageChrome = {
	runtime: {
		sendMessage(message: { type: string }): Promise<unknown>;
	};
};

test("shares popup settings with options and reaches the MV3 background worker", async ({
	context,
	extensionId,
}) => {
	await context.route("http://localhost:7801/api/v1/client/meta", (route) =>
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
	await popupPage
		.getByRole("textbox", { name: /API base URL/i })
		.fill("http://localhost:7801");
	await popupPage.getByRole("button", { name: "Check connection" }).click();
	await popupPage.getByRole("button", { name: "Apply endpoint" }).click();
	await popupPage.getByRole("link", { exact: true, name: "Welcome" }).click();
	const opening = context.waitForEvent("page");
	await popupPage.getByRole("button", { name: "Open in full page" }).click();
	const optionsPage = await opening;
	await optionsPage.waitForURL(
		`chrome-extension://${extensionId}/options.html?route=%2Fwelcome`,
	);
	await optionsPage
		.getByRole("link", { exact: true, name: "Client Settings" })
		.first()
		.click();
	await expect(
		optionsPage.getByRole("textbox", { name: /API base URL/i }),
	).toHaveValue("http://localhost:7801/");

	const sidepanelPage = await context.newPage();
	await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);
	await expect(
		sidepanelPage
			.getByText("Side panel", { exact: true })
			.filter({ visible: true }),
	).toBeVisible();

	const response = await optionsPage.evaluate(() =>
		(
			Reflect.get(globalThis, "chrome") as ExtensionPageChrome
		).runtime.sendMessage({ type: "amagi.sync.status" }),
	);
	expect(response).toEqual({
		status: "idle",
		message: "local bookmark sync is idle",
	});
});

async function signInFromPopup(context: BrowserContext, extensionId: string) {
	const endpoint = "http://localhost:7801";
	await context.route(`${endpoint}/api/**`, (route) =>
		route.fulfill({
			json: route.request().url().endsWith("/user-info")
				? {
						source: "work",
						subject: "example",
						display_name: "Example",
						principal_resolution: { status: "resolved" },
					}
				: [],
		}),
	);
	await context.route(`${endpoint}/api/v1/client/meta`, (route) =>
		route.fulfill({
			json: {
				service: "amagi",
				defaultOidcSource: "work",
				oidcSources: [
					{
						source: "work",
						displayName: "Work",
						type: "oidc-token-set",
						loginPath: "/api/v1/auth/token-set/oidc/source/work/start",
						configProjectionPath:
							"/api/v1/auth/token-set/oidc/source/work/config",
					},
				],
			},
		}),
	);
	await context.route(
		`${endpoint}/api/v1/auth/token-set/oidc/source/work/start*`,
		(route) =>
			route.fulfill({
				status: 200,
				contentType: "text/html",
				body: "<!doctype html><html><body><h1>OIDC Login</h1></body></html>",
			}),
	);

	const base = `chrome-extension://${extensionId}`;
	const popup = await context.newPage();
	await popup.goto(`${base}/popup.html`);
	await popup.evaluate(async (apiBaseUrl) => {
		const chrome = Reflect.get(globalThis, "chrome");
		await chrome.storage.local.set({
			"amagi.client.settings": {
				apiBaseUrl,
				enabledAuthSources: ["work"],
				selectedAuthSource: "work",
				logLevel: "info",
			},
		});
	}, endpoint);
	await popup.reload();
	await expect(
		popup.getByRole("button", { name: "Continue with Work" }),
	).toBeVisible();

	const newTabPromise = context.waitForEvent("page");
	await popup.getByRole("button", { name: "Continue with Work" }).click();
	const authTab = await newTabPromise;
	await authTab.waitForURL(
		`${endpoint}/api/v1/auth/token-set/oidc/source/work/start*`,
	);
	const authUrl = new URL(authTab.url());
	const callback = authUrl.searchParams.get("post_auth_redirect_uri");
	expect(callback).toBe(`${base}/options.html`);
	expect(authUrl.searchParams.get("callback_routing_key")).toBe("work");
	expect(popup.url()).toBe(`${base}/popup.html`);
	await authTab.goto(
		`${callback}#securitydept=v1&kind=token_set_backend_oidc_callback&callback_routing_key=work&access_token=test-at&id_token=test-id`,
	);
	await expect(authTab).toHaveURL(`${base}/options.html`);
	await expect(
		authTab.getByRole("link", { name: "Libraries", exact: true }),
	).toBeVisible();
	await popup.reload();
	await expect(
		popup.getByRole("link", { name: "Libraries", exact: true }),
	).toBeVisible();
	return popup;
}

test("popup login opens a new tab and restores the options callback session", async ({
	context,
	extensionId,
}) => {
	await signInFromPopup(context, extensionId);
});

test("reopening the popup restores the profile form until the user dismisses it", async ({
	context,
	extensionId,
}) => {
	const popup = await signInFromPopup(context, extensionId);
	await popup.getByRole("link", { name: "Sync", exact: true }).click();
	await popup.getByRole("link", { name: "Create a profile" }).click();
	await popup.getByRole("textbox", { name: "Name" }).fill("Work bookmarks");
	const url = popup.url();
	await popup.close();
	const reopened = await context.newPage();
	await reopened.goto(url);
	await expect(reopened.getByRole("textbox", { name: "Name" })).toHaveValue(
		"Work bookmarks",
	);
	await reopened.getByRole("link", { name: "Libraries", exact: true }).click();
	await reopened.getByRole("link", { name: "Sync", exact: true }).click();
	await reopened.getByRole("link", { name: "Create a profile" }).click();
	await expect(reopened.getByRole("textbox", { name: "Name" })).toHaveValue("");
});

test("context menu capture resumes alongside the underlying draft and clears only on dismissal or save", async ({
	context,
	extensionId,
}) => {
	const popup = await signInFromPopup(context, extensionId);
	const url = popup.url();
	await popup.getByRole("link", { name: "Sync", exact: true }).click();
	await popup.getByRole("link", { name: "Create a profile" }).click();
	await popup.getByRole("textbox", { name: "Name" }).fill("Work bookmarks");

	const api = "http://localhost:7801/api/v1";
	const library = {
		id: "normal",
		name: "Reading",
		kind: "normal",
		currentRevisionClock: 1,
	};
	const root = {
		id: "root",
		libraryId: library.id,
		title: "Reading",
		nodeType: "folder",
		parentId: null,
		isDeleted: false,
	};
	await context.route(`${api}/libraries`, (route) =>
		route.fulfill({ json: [library] }),
	);
	await context.route(`${api}/libraries/normal/tree`, (route) =>
		route.fulfill({ json: { library, nodes: [root] } }),
	);
	await context.route(`${api}/nodes/lookup?*`, (route) =>
		route.fulfill({ json: { matches: [] } }),
	);
	const saved: unknown[] = [];
	await context.route(`${api}/libraries/normal/nodes`, (route) => {
		const input = route.request().postDataJSON();
		saved.push(input);
		return route.fulfill({
			json: { ...input, id: "saved", libraryId: library.id },
		});
	});

	const openFromMenu = async (previous: Page) => {
		await previous.close();
		const worker = context.serviceWorkers()[0];
		if (!worker) throw new Error("Extension worker unavailable");
		await worker.evaluate(() =>
			Reflect.get(globalThis, "chrome").storage.session.set({
				"amagi.extension.pending-capture": {
					url: "https://example.com/reading",
					title: "Example",
					createdAt: Date.now(),
				},
			}),
		);

		const page = await context.newPage();
		await page.goto(url);
		const dialog = page.getByRole("dialog", { name: "Capture", exact: true });
		await expect(dialog.getByLabel("Address", { exact: true })).toHaveValue(
			"https://example.com/reading",
		);
		await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue(
			"Example",
		);
		await expect(
			page.getByRole("button", { name: "Create profile", includeHidden: true }),
		).toHaveCount(1);
		const session = await page.evaluate(async () =>
			JSON.stringify(
				await Reflect.get(globalThis, "chrome").storage.session.get(null),
			),
		);
		expect(session).not.toContain("amagi.extension.pending-capture");
		expect(session).not.toContain("/capture");
		return { page, dialog };
	};
	const cancel = await openFromMenu(popup);
	await cancel.dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(cancel.dialog).toHaveCount(0);
	await expect(cancel.page.getByRole("textbox", { name: "Name" })).toHaveValue(
		"Work bookmarks",
	);
	expect(saved).toEqual([]);
	await expect
		.poll(() =>
			cancel.page.evaluate(async () =>
				JSON.stringify(
					await Reflect.get(globalThis, "chrome").storage.session.get(null),
				),
			),
		)
		.not.toContain("https://example.com/reading");
	const editing = await openFromMenu(cancel.page);
	await editing.dialog
		.getByLabel("Title", { exact: true })
		.fill("Edited title");
	await editing.dialog
		.getByLabel("Notes", { exact: true })
		.fill("Keep this note");
	await editing.page.close();
	const page = await context.newPage();
	await page.goto(url);
	const save = { page, dialog: page.getByRole("dialog", { name: "Capture" }) };
	await expect(save.dialog.getByLabel("Notes", { exact: true })).toHaveValue(
		"Keep this note",
	);
	await expect(
		page.getByRole("button", { name: "Create profile", includeHidden: true }),
	).toHaveCount(1);
	const answer = Promise.withResolvers<void>();
	await context.route(
		`${api}/libraries/normal/nodes`,
		async (route) => {
			await answer.promise;
			await route.fulfill({ status: 500, json: { message: "Please retry" } });
		},
		{ times: 1 },
	);
	const submit = save.dialog.getByRole("button", { name: "Save bookmark" });
	await submit.click();
	await expect(save.dialog.getByLabel("Title", { exact: true })).toBeDisabled();
	answer.resolve();
	await expect(
		save.dialog.getByText("The bookmark was not saved"),
	).toBeVisible();
	await expect(save.dialog.getByLabel("Title", { exact: true })).toHaveValue(
		"Edited title",
	);
	await submit.click();
	await expect(save.dialog).toHaveCount(0);
	expect(saved).toEqual([
		expect.objectContaining({
			url: "https://example.com/reading",
			title: "Edited title",
			meta: { description: "Keep this note" },
			parentId: "root",
		}),
	]);
	await expect(save.page.getByRole("textbox", { name: "Name" })).toHaveValue(
		"Work bookmarks",
	);
	await save.page.close();
	const reopened = await context.newPage();
	await reopened.goto(url);
	await expect(reopened.getByRole("textbox", { name: "Name" })).toHaveValue(
		"Work bookmarks",
	);
	await expect(reopened.getByRole("dialog", { name: "Capture" })).toHaveCount(
		0,
	);
});

test("what the popup kept survives a renewed token and goes when signing out", async ({
	context,
	extensionId,
}) => {
	const popup = await signInFromPopup(context, extensionId);
	const url = popup.url();
	await popup.getByRole("link", { name: "Sync", exact: true }).click();
	await popup.getByRole("link", { name: "Create a profile" }).click();
	await popup.getByRole("textbox", { name: "Name" }).fill("Work bookmarks");
	await popup.close();

	const options = await context.newPage();
	await options.goto(`chrome-extension://${extensionId}/options.html`);
	await expect(
		options.getByRole("link", { name: "Libraries", exact: true }),
	).toBeVisible();
	const hasDraft = () =>
		options.evaluate(async () => {
			const chrome = Reflect.get(globalThis, "chrome");
			const stored = await chrome.storage.session.get(null);
			return JSON.stringify(stored).includes("Work bookmarks");
		});
	expect(await hasDraft()).toBe(true);
	// What renewing a token leaves behind: the same person with another one.
	const renewed = await options.evaluate(async () => {
		const { local } = Reflect.get(globalThis, "chrome").storage;
		let count = 0;
		for (const [key, value] of Object.entries(await local.get(null))) {
			const text = JSON.stringify(value);
			if (!text.includes("test-at")) continue;
			count++;
			await local.set({
				[key]: JSON.parse(text.replaceAll("test-at", "renewed-at")),
			});
		}
		return count;
	});
	expect(renewed).toBeGreaterThan(0);

	const reopened = await context.newPage();
	await reopened.goto(url);
	await expect(reopened.getByRole("textbox", { name: "Name" })).toHaveValue(
		"Work bookmarks",
	);
	await reopened.close();

	await options.reload();
	await options.getByRole("button", { name: "Log out", exact: true }).click();
	await options
		.getByRole("dialog")
		.getByRole("button", { name: "Log out", exact: true })
		.click();
	await expect.poll(hasDraft).toBe(false);
});

test("popup keeps its bottom tabs pinned while scrolling", async ({
	context,
	extensionId,
}) => {
	const base = `chrome-extension://${extensionId}`;
	const popup = await context.newPage();
	await popup.setViewportSize({ width: 400, height: 600 });

	await popup.goto(`${base}/popup.html`);
	await expect(
		popup.getByRole("heading", { level: 1, name: "Client Settings" }),
	).toBeVisible();

	const tabs = popup.locator(".app-tabs");
	await expect(tabs).toBeVisible();
	const distanceFromBottom = () =>
		tabs.evaluate((element) =>
			Math.abs(element.getBoundingClientRect().bottom - window.innerHeight),
		);
	expect(await distanceFromBottom()).toBeLessThanOrEqual(2);

	const scrollPane = popup.locator(".page > div").first();
	await scrollPane.hover();
	await popup.mouse.wheel(0, 1200);
	await expect
		.poll(() => scrollPane.evaluate((pane) => pane.scrollTop))
		.toBeGreaterThan(0);
	expect(await popup.evaluate(() => window.scrollY)).toBe(0);
	expect(await distanceFromBottom()).toBeLessThanOrEqual(2);
});

test("choosing a segmented option never scrolls the frame out of the window", async ({
	context,
	extensionId,
}) => {
	const options = await context.newPage();
	await options.setViewportSize({ width: 1024, height: 600 });
	await options.goto(
		`chrome-extension://${extensionId}/options.html?route=%2Fclient-settings`,
	);

	const choice = options.getByRole("radio", { name: "Compact" });
	const label = options.locator("label", { has: choice });
	await label.scrollIntoViewIfNeeded();
	const before = await label.boundingBox();
	await label.click();
	await expect(choice).toBeChecked();

	expect((await label.boundingBox())?.y).toBeCloseTo(before?.y ?? 0, -1);
	expect(
		await options
			.locator(".app-frame")
			.evaluate((frame) => [frame.scrollTop, frame.getBoundingClientRect().y]),
	).toEqual([0, 0]);
});
