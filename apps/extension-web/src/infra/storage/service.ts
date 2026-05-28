import type { StorageArea, StorageService } from "@ethaxon/amagi-app-core";
import type {
	BrowserLike,
	BrowserStorageAreaLike,
} from "@ethaxon/amagi-app-core/infra/webext";

const EXTENSION_SESSION_STORAGE_KEY_PREFIX = "amagi.extension.session.";

interface AsyncStorageArea extends StorageArea {
	getRaw(key: string): Promise<string | null>;
	getJson<T>(key: string): Promise<T | null>;
	keys(): Promise<string[]>;
	setRaw(key: string, value: string): Promise<void>;
	setJson(key: string, value: unknown): Promise<void>;
	remove(key: string): Promise<void>;
	clear(): Promise<void>;
}

interface ExtensionStorageService extends StorageService {
	local: AsyncStorageArea;
	session: AsyncStorageArea;
}

export function createExtensionStorageService(
	browser: BrowserLike,
): ExtensionStorageService {
	const localArea = createBrowserStorageArea(getRequiredStorageArea(browser));
	return {
		local: localArea,
		session: browser.storage?.session
			? createBrowserStorageArea(browser.storage.session)
			: createScopedStorageArea(
					localArea,
					EXTENSION_SESSION_STORAGE_KEY_PREFIX,
				),
	};
}

function createBrowserStorageArea(
	storageArea: BrowserStorageAreaLike,
): AsyncStorageArea {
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
		async clear() {
			if (typeof storageArea.clear === "function") {
				await storageArea.clear();
				return;
			}

			const keys = Object.keys(await storageArea.get(null));
			if (keys.length === 0) {
				return;
			}
			await removeBrowserStorageKeys(storageArea, keys);
		},
		async keys() {
			return Object.keys(await storageArea.get(null));
		},
	};
}

function createScopedStorageArea(
	delegate: AsyncStorageArea,
	prefix: string,
): AsyncStorageArea {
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
		async clear() {
			const keys = await delegate.keys();
			for (const key of keys) {
				if (key.startsWith(prefix)) {
					await delegate.remove(key);
				}
			}
		},
		async keys() {
			const keys = await delegate.keys();
			return keys
				.filter((key) => key.startsWith(prefix))
				.map((key) => key.slice(prefix.length));
		},
	};
}

function getRequiredStorageArea(browser: BrowserLike): BrowserStorageAreaLike {
	const storageArea = browser.storage?.local;
	if (!storageArea) {
		throw new Error("browser storage API is unavailable");
	}
	return storageArea;
}

async function removeBrowserStorageKeys(
	storageArea: BrowserStorageAreaLike,
	keys: string | string[],
) {
	if (typeof storageArea.remove !== "function") {
		throw new Error("browser storage remove API is unavailable");
	}
	await storageArea.remove(keys);
}
