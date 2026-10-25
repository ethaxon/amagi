import {
	type ClientLocale,
	normalizeClientLocale,
	resolveClientLocale,
	type SupportedLocale,
} from "@ethaxon/amagi-app-core/i18n/locale";
import { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "@ethaxon/amagi-app-core/settings";
import type { StorageService } from "@ethaxon/amagi-app-core/storage";
import { contextMenuTitles } from "../i18n/context-menu";
import {
	type ContextMenuClick,
	ContextMenuId,
	type ContextMenuTab,
	type MenuCapture,
} from "./menu-click";
import { storePendingCapture } from "./pending-capture";
/** Tells the options page that it was opened to capture. */
export const CAPTURE_PAGE_PATH = "/options.html?capture";

const WEB_PATTERNS = ["http://*/*", "https://*/*"];

export interface ContextMenuApi {
	runtime?: {
		getURL?: (path: typeof CAPTURE_PAGE_PATH) => string;
	};
	contextMenus?: {
		create(properties: {
			id: string;
			title: string;
			contexts: ["page"] | ["link"];
			documentUrlPatterns?: string[];
			targetUrlPatterns?: string[];
		}): unknown;
		update?(id: string, properties: { title: string }): void | Promise<void>;
		removeAll(): Promise<void>;
		onClicked: {
			addListener(
				handler: (info: ContextMenuClick, tab?: ContextMenuTab) => void,
			): void;
		};
	};
	tabs?: { create?: (properties: { url: string }) => Promise<unknown> };
}

export interface ContextMenuHandlers {
	handleInstalled(): Promise<void>;
	handleStorageChanged(
		changes: Record<string, { newValue?: unknown }>,
		areaName: string,
	): void;
	handleCapture(capture: MenuCapture): Promise<void>;
}

/** Builds context-menu capture handlers over an initialized storage service. */
export function createContextMenuHandlers(
	browser: ContextMenuApi,
	storage: StorageService,
): ContextMenuHandlers {
	return {
		async handleInstalled() {
			const { contextMenus } = browser;
			if (!contextMenus) {
				return;
			}
			const locale = await readContextMenuLocale(storage);
			await contextMenus.removeAll();
			const titles = contextMenuTitles[locale];
			contextMenus.create({
				id: ContextMenuId.Page,
				title: titles[ContextMenuId.Page],
				contexts: ["page"],
				documentUrlPatterns: WEB_PATTERNS,
			});
			contextMenus.create({
				id: ContextMenuId.Link,
				title: titles[ContextMenuId.Link],
				contexts: ["link"],
				targetUrlPatterns: WEB_PATTERNS,
			});
		},
		handleStorageChanged(changes, areaName) {
			const { contextMenus } = browser;
			if (
				!contextMenus ||
				areaName !== "local" ||
				!contextMenus.update ||
				!(APP_CORE_CLIENT_SETTINGS_STORAGE_KEY in changes)
			) {
				return;
			}
			const locale = resolveClientLocale({
				preferredLanguages: navigator.languages,
				locale: localeFromStoredSettings(
					changes[APP_CORE_CLIENT_SETTINGS_STORAGE_KEY]?.newValue,
				),
			});
			const titles = contextMenuTitles[locale];
			void contextMenus.update(ContextMenuId.Page, {
				title: titles[ContextMenuId.Page],
			});
			void contextMenus.update(ContextMenuId.Link, {
				title: titles[ContextMenuId.Link],
			});
		},
		async handleCapture({ page, popupOpened }) {
			const [, didOpenPopup] = await Promise.all([
				storePendingCapture(storage, page),
				popupOpened,
			]);
			if (!didOpenPopup) {
				await browser.tabs?.create?.({
					url:
						browser.runtime?.getURL?.(CAPTURE_PAGE_PATH) ?? CAPTURE_PAGE_PATH,
				});
			}
		},
	};
}

async function readContextMenuLocale(
	storage: StorageService,
): Promise<SupportedLocale> {
	const stored = await storage.local.getJson<unknown>(
		APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
	);
	return resolveClientLocale({
		preferredLanguages: navigator.languages,
		locale: localeFromStoredSettings(stored),
	});
}

function localeFromStoredSettings(stored: unknown): ClientLocale {
	return normalizeClientLocale(
		stored && typeof stored === "object" && "locale" in stored
			? stored.locale
			: undefined,
	);
}
