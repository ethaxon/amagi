import { Storage } from "@ethaxon/amagi-app-core/app/ports";
import type {
	StorageArea,
	StorageService,
} from "@ethaxon/amagi-app-core/storage";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ExtensionStorageApiTrait, ExtensionStorageAreaApi } from "./api";
import { ExtensionStorageApi } from "./api";

const EXTENSION_SESSION_STORAGE_KEY_PREFIX = "amagi.extension.session.";

interface ExtensionStorageArea extends StorageArea {
	removeMany(keys: string[]): Promise<void>;
}
/** One storage service for the UI surfaces and the background worker. */
export const ExtensionStorageLive = Layer.effect(
	Storage,
	Effect.gen(function* () {
		return createExtensionStorageService(yield* ExtensionStorageApi);
	}),
);

/** A browser without storage fails each call rather than construction. */
export function createExtensionStorageService(
	browser: Partial<ExtensionStorageApiTrait>,
): StorageService {
	const localArea = createBrowserStorageArea(() =>
		getRequiredStorageArea(browser),
	);
	const sessionArea = browser.storage?.session;
	return {
		local: localArea,
		session: sessionArea
			? createBrowserStorageArea(() => sessionArea)
			: createScopedStorageArea(
					localArea,
					EXTENSION_SESSION_STORAGE_KEY_PREFIX,
				),
	};
}

function createBrowserStorageArea(
	resolveArea: () => ExtensionStorageAreaApi,
): ExtensionStorageArea {
	const listKeys = async (): Promise<string[]> => {
		const storageArea = resolveArea();
		if (typeof storageArea.getKeys === "function") {
			return storageArea.getKeys();
		}
		return Object.keys(await storageArea.get(null));
	};

	return {
		async getRaw(key) {
			const stored = await resolveArea().get(key);
			const value = stored[key];
			return typeof value === "string" ? value : null;
		},
		async setRaw(key, value) {
			await resolveArea().set({ [key]: value });
		},
		async getJson<T>(key: string) {
			const stored = await resolveArea().get(key);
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
			await resolveArea().set({ [key]: value });
		},
		async remove(key) {
			await removeBrowserStorageKeys(resolveArea(), key);
		},
		async removeMany(keys) {
			if (keys.length === 0) {
				return;
			}
			await removeBrowserStorageKeys(resolveArea(), keys);
		},
		async clear() {
			const storageArea = resolveArea();
			if (typeof storageArea.clear === "function") {
				await storageArea.clear();
				return;
			}

			const keys = await listKeys();
			if (keys.length === 0) {
				return;
			}
			await removeBrowserStorageKeys(resolveArea(), keys);
		},
		keys: listKeys,
	};
}

function createScopedStorageArea(
	delegate: ExtensionStorageArea,
	prefix: string,
): ExtensionStorageArea {
	return {
		getRaw(key) {
			return delegate.getRaw(prefix + key);
		},
		setRaw(key, value) {
			return delegate.setRaw(prefix + key, value);
		},
		getJson(key) {
			return delegate.getJson(prefix + key);
		},
		setJson(key, value) {
			return delegate.setJson(prefix + key, value);
		},
		remove(key) {
			return delegate.remove(prefix + key);
		},
		removeMany(keys) {
			return delegate.removeMany(keys.map((key) => prefix + key));
		},
		async clear() {
			const keys = (await delegate.keys()).filter((key) =>
				key.startsWith(prefix),
			);
			if (keys.length === 0) {
				return;
			}
			await delegate.removeMany(keys);
		},
		async keys() {
			const keys = await delegate.keys();
			return keys
				.filter((key) => key.startsWith(prefix))
				.map((key) => key.slice(prefix.length));
		},
	};
}

function getRequiredStorageArea(
	browser: Partial<ExtensionStorageApiTrait>,
): ExtensionStorageAreaApi {
	const storageArea = browser.storage?.local;
	if (!storageArea) {
		throw new Error("browser storage API is unavailable");
	}
	return storageArea;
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
