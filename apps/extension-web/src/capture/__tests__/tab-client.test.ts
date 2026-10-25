import { TabCapture } from "@ethaxon/amagi-app-core/app/ports";
import { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "@ethaxon/amagi-app-core/settings";
import { describe, expect, it, vi } from "vitest";
import {
	createTestExtensionPageApi,
	resolveWithExtensionPageApi,
} from "../../pages/__tests__/browser-api.fixture";
import { createExtensionStorageService } from "../../storage/extension-storage";
import { CAPTURE_PAGE_PATH, createContextMenuHandlers } from "../context-menu";
import {
	beginMenuCapture,
	type ContextMenuClick,
	ContextMenuId,
	type ContextMenuTab,
} from "../menu-click";
import { hasPendingCapture, storePendingCapture } from "../pending-capture";
import { ExtensionTabCaptureLive } from "../tab-client";

function createCaptureBrowser(
	overrides: { action?: { openPopup: () => Promise<void> } } = {},
) {
	let stored: Record<string, unknown> = {};
	let localItems: Record<string, unknown> = {};
	const create = vi.fn();
	const update = vi.fn(async () => {});
	const createTab = vi.fn(async () => ({}));
	const openPopup = vi.fn(async () => {});
	const localStorageArea = {
		get: async (key?: string | string[] | Record<string, unknown> | null) =>
			typeof key === "string" ? { [key]: localItems[key] } : { ...localItems },
		set: async (items: Record<string, unknown>) => {
			localItems = { ...localItems, ...items };
		},
	};
	const sessionStorageArea = {
		get: async () => ({ ...stored }),
		set: async (items: Record<string, unknown>) => {
			stored = { ...stored, ...items };
		},
		remove: async () => {
			stored = {};
		},
	};
	const browser = {
		storage: {
			local: localStorageArea,
			session: sessionStorageArea,
		},
		runtime: {
			getURL: (path: string) => `chrome-extension://amagi${path}`,
		},
		contextMenus: {
			create,
			update,
			removeAll: vi.fn(async () => {}),
			onClicked: { addListener: vi.fn() },
		},
		action: { openPopup },
		tabs: { create: createTab },
		...overrides,
	};
	const storage = createExtensionStorageService(browser);
	const handlers = createContextMenuHandlers(browser, storage);
	return {
		browser,
		storage,
		create,
		update,
		createTab,
		openPopup,
		install: handlers.handleInstalled,
		async click(info: ContextMenuClick, tab?: ContextMenuTab) {
			const capture = beginMenuCapture({ info, tab, action: browser.action });
			if (capture) await handlers.handleCapture(capture);
		},
		setLocal: (items: Record<string, unknown>) => {
			localItems = items;
		},
		changeLocal: (
			changes: Record<string, { newValue?: unknown }>,
			areaName = "local",
		) => handlers.handleStorageChanged(changes, areaName),
		client: resolveWithExtensionPageApi(
			TabCapture,
			ExtensionTabCaptureLive,
			createTestExtensionPageApi({
				storage: { local: localStorageArea, session: sessionStorageArea },
			}),
		),
	};
}

describe("context menu capture", () => {
	it("creates its items once per install, for web pages and links only", async () => {
		const host = createCaptureBrowser();
		expect(host.create).not.toHaveBeenCalled();
		await host.install();
		expect(host.create).toHaveBeenCalledTimes(2);
		expect(host.browser.contextMenus.removeAll).toHaveBeenCalledTimes(1);
		const patterns = ["http://*/*", "https://*/*"];
		expect(host.create.mock.calls).toEqual([
			[
				{
					id: ContextMenuId.Page,
					title: "Save page to Amagi",
					contexts: ["page"],
					documentUrlPatterns: patterns,
				},
			],
			[
				{
					id: ContextMenuId.Link,
					title: "Save link to Amagi",
					contexts: ["link"],
					targetUrlPatterns: patterns,
				},
			],
		]);
	});

	it("opens the popup within the click and hands the page over once", async () => {
		const host = createCaptureBrowser();
		const captured = host.click(
			{ menuItemId: ContextMenuId.Page, pageUrl: "https://a.example/" },
			{ url: "https://a.example/#part", title: " A " },
		);
		expect(host.openPopup).toHaveBeenCalledTimes(1);
		await captured;
		expect(await hasPendingCapture(host.storage)).toBe(true);
		await expect(host.client.consumePendingContextCapture()).resolves.toEqual({
			url: "https://a.example/#part",
			title: "A",
		});
		await expect(
			host.client.consumePendingContextCapture(),
		).resolves.toBeNull();
		expect(host.createTab).not.toHaveBeenCalled();
	});

	it("opens a capture page where the popup cannot be opened", async () => {
		for (const action of [
			undefined,
			{ openPopup: () => Promise.reject(new Error("no window")) },
		]) {
			const host = createCaptureBrowser({ action });
			await host.click({
				menuItemId: ContextMenuId.Link,
				linkUrl: "https://b.example/",
				linkText: "B",
			});
			expect(host.createTab).toHaveBeenCalledWith({
				url: `chrome-extension://amagi${CAPTURE_PAGE_PATH}`,
			});
			await expect(host.client.consumePendingContextCapture()).resolves.toEqual(
				{ url: "https://b.example/", title: "B" },
			);
		}
	});

	it("ignores what is not a web address, and what was given up on", async () => {
		const host = createCaptureBrowser();
		await host.click({
			menuItemId: ContextMenuId.Link,
			linkUrl: "mailto:a@b.c",
		});
		await host.click({
			menuItemId: ContextMenuId.Page,
			pageUrl: "about:blank",
		});
		await host.click({ menuItemId: "other", linkUrl: "https://a.example/" });
		expect(host.openPopup).not.toHaveBeenCalled();

		const now = vi
			.spyOn(Temporal.Now, "instant")
			.mockReturnValue(Temporal.Instant.fromEpochMilliseconds(0));
		await storePendingCapture(host.storage, {
			url: "https://a.example/",
			title: "A",
		});
		now.mockReturnValue(Temporal.Instant.fromEpochMilliseconds(11 * 60_000));
		expect(await hasPendingCapture(host.storage)).toBe(false);
		await expect(
			host.client.consumePendingContextCapture(),
		).resolves.toBeNull();
		now.mockRestore();
	});

	it("uses the stored locale and updates titles when it changes", async () => {
		const host = createCaptureBrowser();
		host.setLocal({
			[APP_CORE_CLIENT_SETTINGS_STORAGE_KEY]: { locale: "zh-CN" },
		});
		await host.install();
		expect(host.create).toHaveBeenCalledTimes(2);
		expect(host.create.mock.calls.map((call) => call[0].title)).toEqual([
			"保存页面到 Amagi",
			"保存链接到 Amagi",
		]);

		host.changeLocal({
			[APP_CORE_CLIENT_SETTINGS_STORAGE_KEY]: { newValue: { locale: "en" } },
		});
		expect(host.update).toHaveBeenCalledWith(ContextMenuId.Page, {
			title: "Save page to Amagi",
		});
		expect(host.update).toHaveBeenCalledWith(ContextMenuId.Link, {
			title: "Save link to Amagi",
		});

		host.update.mockClear();
		host.changeLocal(
			{
				[APP_CORE_CLIENT_SETTINGS_STORAGE_KEY]: {
					newValue: { locale: "zh-CN" },
				},
			},
			"session",
		);
		expect(host.update).not.toHaveBeenCalled();
	});
});

describe("tab capture", () => {
	it("reports web pages of this window only", async () => {
		const query = vi.fn(async (filter: { active?: boolean }) =>
			filter.active
				? [{ url: "chrome://settings/", title: "Settings" }]
				: [
						{ url: "https://a.example/", title: " A " },
						{ url: "chrome-extension://amagi/options.html", title: "Amagi" },
						{ url: "file:///tmp/a.html", title: "File" },
						{ title: "No address" },
						{ url: "http://b.example/" },
					],
		);
		const client = resolveWithExtensionPageApi(
			TabCapture,
			ExtensionTabCaptureLive,
			createTestExtensionPageApi({ tabs: { query } }),
		);
		await expect(client.getActiveTab()).resolves.toBeNull();
		await expect(client.listWindowTabs()).resolves.toEqual([
			{ url: "https://a.example/", title: "A" },
			{ url: "http://b.example/", title: "" },
		]);
		expect(query.mock.calls).toEqual([
			[{ active: true, currentWindow: true }],
			[{ currentWindow: true }],
		]);
	});

	it("finds nothing where the browser has no tabs", async () => {
		const client = resolveWithExtensionPageApi(
			TabCapture,
			ExtensionTabCaptureLive,
			createTestExtensionPageApi({ tabs: undefined }),
		);
		await expect(client.getActiveTab()).resolves.toBeNull();
		await expect(client.listWindowTabs()).resolves.toEqual([]);
	});
});
