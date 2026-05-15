import type { RecordStore } from "./core";

export type {
	AmagiAuthClient,
	CreateAmagiAuthClientOptions,
	EnsureAmagiAuthReadyOptions,
	LoadAmagiBoundUserInfoOptions,
	LoginToAmagiOptions,
} from "./web";
export { createAmagiAuthClient } from "./web";

export interface BrowserStorageAreaLike {
	get(
		keys?: string | string[] | Record<string, unknown> | null,
	): Promise<Record<string, unknown>>;
	set(items: Record<string, unknown>): Promise<void>;
	remove(keys: string | string[]): Promise<void>;
}

export interface CreateBrowserStorageRecordStoreOptions {
	storageArea: BrowserStorageAreaLike;
	prefix?: string;
}

export function createBrowserStorageRecordStore(
	options: CreateBrowserStorageRecordStoreOptions,
): RecordStore {
	const prefix = options.prefix ?? "";

	return {
		async get(key) {
			const stored = await options.storageArea.get(prefix + key);
			const value = stored[prefix + key];
			return typeof value === "string" ? value : null;
		},
		async set(key, value) {
			await options.storageArea.set({ [prefix + key]: value });
		},
		async take(key) {
			const storageKey = prefix + key;
			const stored = await options.storageArea.get(storageKey);
			const value = stored[storageKey];
			await options.storageArea.remove(storageKey);
			return typeof value === "string" ? value : null;
		},
		async remove(key) {
			await options.storageArea.remove(prefix + key);
		},
	};
}
