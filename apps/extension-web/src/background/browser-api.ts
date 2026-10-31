import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type { WebExtensionBookmarksApi } from "../bookmarks/webextension-api";
import type { ContextMenuApi } from "../capture/context-menu";
import type { ExtensionPagePath } from "../pages/paths";
import {
	ExtensionStorageApi,
	type ExtensionStorageApiTrait,
} from "../storage/api";
import type { SyncSchedulerExtensionApi } from "../sync/scheduler";

/** What the background answers with; `true` keeps the response channel open. */
export type BackgroundMessageListener = (
	message: unknown,
	sender: unknown,
	sendResponse: (response: unknown) => void,
) => true | undefined;

/**
 * WebExtension APIs available to the MV3 background Service Worker / event
 * page. Excludes foreground-only capabilities such as `runtime.sendMessage`,
 * `tabs.query`, `windows.create`, and `permissions`.
 */
export interface BackgroundExtensionApiTrait extends ExtensionStorageApiTrait {
	bookmarks: WebExtensionBookmarksApi;
	storage: ExtensionStorageApiTrait["storage"] & {
		onChanged: {
			addListener(
				handler: (
					changes: Record<string, { newValue?: unknown }>,
					areaName: string,
				) => void,
			): void;
		};
	};
	runtime: {
		getURL(path: ExtensionPagePath): string;
		onMessage: {
			addListener(listener: BackgroundMessageListener): void;
		};
		onInstalled: {
			addListener(handler: () => void): void;
		};
	};
	alarms: NonNullable<SyncSchedulerExtensionApi["alarms"]>;
	/** Absent on platforms without context menus (e.g. mobile). */
	contextMenus?: NonNullable<ContextMenuApi["contextMenus"]>;
	/** Manifest V3 toolbar action (`openPopup` is absent on some browsers). */
	action?: NonNullable<SyncSchedulerExtensionApi["action"]> & {
		openPopup?: () => Promise<void>;
	};
	/** Manifest V2 fallback toolbar action. */
	browserAction?: NonNullable<SyncSchedulerExtensionApi["browserAction"]>;
	/** Fallback for opening an extension page when `action.openPopup` is unavailable. */
	tabs?: {
		create?(properties: { url: string }): Promise<unknown>;
	};
}

export class BackgroundExtensionApi extends Context.Service<
	BackgroundExtensionApi,
	BackgroundExtensionApiTrait
>()("amagi/extension/BackgroundExtensionApi") {}

export function backgroundBrowserLayer(browser: BackgroundExtensionApiTrait) {
	return Layer.mergeAll(
		Layer.succeed(ExtensionStorageApi, browser),
		Layer.succeed(BackgroundExtensionApi, browser),
	);
}
