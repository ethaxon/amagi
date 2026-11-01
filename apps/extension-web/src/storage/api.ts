import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { browser } from "wxt/browser";
export interface ExtensionStorageAreaApi {
	get(
		keys?: string | string[] | Record<string, unknown> | null,
	): Promise<Record<string, unknown>>;
	getKeys?(): Promise<string[]>;
	set(items: Record<string, unknown>): Promise<void>;
	remove?(keys: string | string[]): Promise<void>;
	clear?(): Promise<void>;
}

/**
 * Both foreground pages and the background worker provide this storage API
 * so `ExtensionStorageLive` can run in either context.
 */
export interface ExtensionStorageApiTrait {
	storage: {
		local: ExtensionStorageAreaApi;
		/** Only a native session area can be shared across extension surfaces. */
		session?: ExtensionStorageAreaApi;
	};
}

export class ExtensionStorageApi extends Context.Service<
	ExtensionStorageApi,
	ExtensionStorageApiTrait
>()("amagi/extension/ExtensionStorageApi") {}

export const ExtensionStorageApiLive = Layer.succeed(
	ExtensionStorageApi,
	browser,
);
