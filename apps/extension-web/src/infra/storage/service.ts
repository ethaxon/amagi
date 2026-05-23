import type { StorageService } from "@ethaxon/amagi-app-core";
import { createBrowserStorageRecordStore } from "@ethaxon/amagi-app-core/infra/auth/webext";
import type { BrowserLike } from "@ethaxon/amagi-webext";
import {
	type ExtensionConfig,
	loadExtensionConfig,
	saveExtensionConfig,
	validateExtensionConfig,
} from "../../extension/state";

export function createExtensionStorageService(
	browser: BrowserLike,
): StorageService {
	return {
		loadSettings() {
			return loadExtensionConfig(getExtensionStorageArea(browser));
		},
		async saveSettings(settings) {
			const validatedConfig = validateExtensionConfig(
				settings as ExtensionConfig,
			);
			if (!validatedConfig.isValid) {
				throw new Error(validatedConfig.message);
			}

			await saveExtensionConfig(
				getExtensionStorageArea(browser),
				validatedConfig.config,
			);
		},
		createPersistentRecordStore(namespace) {
			return createBrowserStorageRecordStore({
				storageArea: getExtensionStorageArea(browser),
				prefix: `amagi.extension.${namespace}.persistent.`,
			});
		},
		createSessionRecordStore(namespace) {
			return createBrowserStorageRecordStore({
				storageArea: getExtensionStorageArea(browser),
				prefix: `amagi.extension.${namespace}.session.`,
			});
		},
	};
}

function getExtensionStorageArea(browser: BrowserLike) {
	const storageArea = browser.storage?.local;
	if (!storageArea) {
		throw new Error("browser storage API is unavailable");
	}

	return {
		get: storageArea.get.bind(storageArea),
		set: storageArea.set.bind(storageArea),
		remove:
			typeof (storageArea as { remove?: unknown }).remove === "function"
				? (
						storageArea as unknown as {
							remove: (keys: string | string[]) => Promise<void>;
						}
					).remove.bind(storageArea)
				: async () => {},
	};
}
