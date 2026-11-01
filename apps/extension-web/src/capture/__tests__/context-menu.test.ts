import { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "@ethaxon/amagi-app-core/settings";
import { createMemoryStorageArea } from "@ethaxon/amagi-app-core/storage";
import { describe, expect, it, vi } from "vitest";
import {
	CAPTURE_FALLBACK_PATH,
	createContextMenuHandlers,
} from "../context-menu";
import {
	beginMenuCapture,
	type ContextMenuClick,
	ContextMenuId,
	type ContextMenuTab,
} from "../menu-click";
import { CaptureRequestStore } from "../request-store";

function createCaptureBrowser(
	overrides: { action?: { openPopup: () => Promise<void> } } = {},
) {
	let localItems: Record<string, unknown> = {};
	const create = vi.fn();
	const update = vi.fn(async () => {});
	const createTab = vi.fn(async () => ({}));
	const openPopup = vi.fn(async () => {});
	const browser = {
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
	const requests = new CaptureRequestStore(createMemoryStorageArea());
	const handlers = createContextMenuHandlers({
		browser,
		requests,
		readSettings: async () => localItems[APP_CORE_CLIENT_SETTINGS_STORAGE_KEY],
	});
	return {
		browser,
		create,
		update,
		createTab,
		openPopup,
		install: handlers.handleInstalled,
		take: () => requests.take(),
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
		await expect(host.take()).resolves.toEqual({
			url: "https://a.example/#part",
			title: "A",
		});
		await expect(host.take()).resolves.toBeNull();
		expect(host.createTab).not.toHaveBeenCalled();
	});

	it("serializes a cold worker write and competing claims", async () => {
		const host = createCaptureBrowser();
		const click = host.click({
			menuItemId: ContextMenuId.Link,
			linkUrl: "https://link.example/",
		});
		const first = host.take();
		const other = host.take();
		await click;
		await expect(first).resolves.toEqual({
			url: "https://link.example/",
			title: "",
		});
		await expect(other).resolves.toBeNull();
	});

	it("opens the options dialog fallback when the popup cannot be opened", async () => {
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
				url: `chrome-extension://amagi${CAPTURE_FALLBACK_PATH}`,
			});
			await expect(host.take()).resolves.toEqual({
				url: "https://b.example/",
				title: "B",
			});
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
		await host.click({
			menuItemId: ContextMenuId.Page,
			pageUrl: "https://a.example/",
		});
		now.mockReturnValue(Temporal.Instant.fromEpochMilliseconds(11 * 60_000));
		await expect(host.take()).resolves.toBeNull();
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
