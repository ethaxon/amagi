import type { StorageService } from "@ethaxon/amagi-app-core";
import {
	loadDashboardClientSettings,
	type StorageLike,
	saveDashboardClientSettings,
} from "../../state";

export interface CreateDashboardStorageServiceOptions {
	persistentStorage?: StorageLike;
	sessionStorage?: StorageLike;
}

export function createDashboardStorageService(
	options: CreateDashboardStorageServiceOptions = {},
): StorageService {
	const persistentStorage =
		options.persistentStorage ?? createMemoryStorageLike();
	const sessionStorage = options.sessionStorage ?? createMemoryStorageLike();

	return {
		loadSettings() {
			return loadDashboardClientSettings(persistentStorage);
		},
		saveSettings(settings) {
			saveDashboardClientSettings(persistentStorage, settings);
		},
		createPersistentRecordStore(namespace) {
			return createStorageLikeRecordStore({
				storage: persistentStorage,
				prefix: `amagi.dashboard.${namespace}.persistent.`,
			});
		},
		createSessionRecordStore(namespace) {
			return createStorageLikeRecordStore({
				storage: sessionStorage,
				prefix: `amagi.dashboard.${namespace}.session.`,
			});
		},
	};
}

function createStorageLikeRecordStore(options: {
	storage: StorageLike;
	prefix: string;
}): ReturnType<StorageService["createPersistentRecordStore"]> {
	const { prefix, storage } = options;
	return {
		async get(key) {
			return storage.getItem(prefix + key);
		},
		async set(key, value) {
			storage.setItem(prefix + key, value);
		},
		async take(key) {
			const storageKey = prefix + key;
			const value = storage.getItem(storageKey);
			storage.removeItem?.(storageKey);
			return value;
		},
		async remove(key) {
			storage.removeItem?.(prefix + key);
		},
	};
}

function createMemoryStorageLike(): StorageLike {
	const values = new Map<string, string>();
	return {
		getItem(key) {
			return values.get(key) ?? null;
		},
		setItem(key, value) {
			values.set(key, value);
		},
		removeItem(key) {
			values.delete(key);
		},
	};
}
