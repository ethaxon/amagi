import { Storage } from "@ethaxon/amagi-app-core/app/ports";
import {
	createMemoryStorageArea,
	createStorageService,
	type StorageArea,
	type StorageService,
} from "@ethaxon/amagi-app-core/storage";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ExtensionStorageApiTrait, ExtensionStorageAreaApi } from "./api";
import { ExtensionStorageApi } from "./api";

// Each extension document and background worker loads its own module instance.
const realm = createMemoryStorageArea();

export const ExtensionStorageLive = Layer.effect(
	Storage,
	Effect.map(ExtensionStorageApi, createExtensionStorageService),
);

export function createExtensionStorageService(
	browser: Partial<ExtensionStorageApiTrait>,
): StorageService {
	const { local, session } = browser.storage ?? {};
	return createStorageService({
		realm,
		local: local ? createBrowserStorageArea(local) : null,
		session: session
			? { area: createBrowserStorageArea(session), shared: true }
			: null,
	});
}

function createBrowserStorageArea(
	storageArea: ExtensionStorageAreaApi,
): StorageArea {
	const listKeys = async (): Promise<string[]> => {
		if (typeof storageArea.getKeys === "function") {
			return storageArea.getKeys();
		}
		return Object.keys(await storageArea.get(null));
	};

	return {
		async getRaw(key) {
			const stored = await storageArea.get(key);
			const value = stored[key];
			return typeof value === "string" ? value : null;
		},
		async setRaw(key, value) {
			await storageArea.set({ [key]: value });
		},
		async getJson<T>(key: string) {
			const stored = await storageArea.get(key);
			const value = stored[key];
			if (value === null || value === undefined) {
				return null;
			}
			if (typeof value === "string") {
				try {
					return JSON.parse(value) as T;
				} catch {
					return null;
				}
			}
			return value as T;
		},
		async setJson(key, value) {
			await storageArea.set({ [key]: value });
		},
		async remove(key) {
			await removeBrowserStorageKeys(storageArea, key);
		},
		async removeMany(keys) {
			if (keys.length === 0) {
				return;
			}
			await removeBrowserStorageKeys(storageArea, keys);
		},
		async clear() {
			if (typeof storageArea.clear === "function") {
				await storageArea.clear();
				return;
			}

			const keys = await listKeys();
			if (keys.length === 0) {
				return;
			}
			await removeBrowserStorageKeys(storageArea, keys);
		},
		keys: listKeys,
	};
}

async function removeBrowserStorageKeys(
	storageArea: ExtensionStorageAreaApi,
	keys: string | string[],
) {
	if (typeof storageArea.remove !== "function") {
		throw new Error("browser storage remove API is unavailable");
	}
	await storageArea.remove(keys);
}
