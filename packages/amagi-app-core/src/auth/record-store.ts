import type { StorageTrait } from "@securitydept/client";
import type { StorageArea } from "../storage/service";

export interface CreateStorageAreaRecordStoreOptions {
	storageArea: StorageArea;
	prefix?: string;
}

export function createStorageAreaRecordStore(
	options: CreateStorageAreaRecordStoreOptions,
): StorageTrait {
	const { prefix = "", storageArea } = options;
	return {
		async get(key) {
			const value = await storageArea.getRaw(prefix + key);
			return typeof value === "string" ? value : null;
		},
		async set(key, value) {
			await storageArea.setRaw(prefix + key, value);
		},
		async take(key) {
			const storageKey = prefix + key;
			const value = await storageArea.getRaw(storageKey);
			await storageArea.remove(storageKey);
			return typeof value === "string" ? value : null;
		},
		async remove(key) {
			await storageArea.remove(prefix + key);
		},
	};
}
