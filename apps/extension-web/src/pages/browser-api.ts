import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { browser } from "wxt/browser";
import type { WebExtensionBookmarksApi } from "../bookmarks/webextension-api";
import { ExtensionStorageApiLive } from "../storage/api";
import type { ExtensionPagePath } from "./paths";

export interface ExtensionTabInfo {
	url?: string;
	title?: string;
}

/**
 * WebExtension APIs available to foreground UI surfaces (`popup`, `options`,
 * `sidepanel`). Excludes background-only capabilities such as `alarms`,
 * `contextMenus`, `action`, `runtime.onMessage`, `runtime.onInstalled`, and
 * `storage.onChanged`.
 */
export interface ExtensionPageApiTrait {
	bookmarks: WebExtensionBookmarksApi;
	runtime: {
		getURL(path: ExtensionPagePath): string;
		sendMessage(message: unknown): Promise<unknown>;
	};
	/** Absent in hosts without tab access. */
	tabs?: {
		query(query: {
			active?: boolean;
			currentWindow: boolean;
		}): Promise<ExtensionTabInfo[]>;
		create?(properties: { url: string }): Promise<unknown>;
	};
	/** Absent on platforms without multi-window management (e.g. mobile). */
	windows?: {
		create?(properties: { url: string }): Promise<unknown>;
	};
	/** Absent on browsers without optional host permissions. */
	permissions?: {
		contains(permissions: { origins: string[] }): Promise<boolean>;
		request(permissions: { origins: string[] }): Promise<boolean>;
	};
}

export class ExtensionPageApi extends Context.Service<
	ExtensionPageApi,
	ExtensionPageApiTrait
>()("amagi/extension/ExtensionPageApi") {}

export const ExtensionPageApiLive = Layer.mergeAll(
	Layer.succeed(ExtensionPageApi, browser),
	ExtensionStorageApiLive,
);
