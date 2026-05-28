import type { StorageArea, StorageService } from "@ethaxon/amagi-app-core";
import type { StorageLike } from "../../state";

interface DashboardStorageArea extends StorageArea {
	getRaw(key: string): Promise<string | null>;
	getJson<T>(key: string): Promise<T | null>;
	keys(): Promise<string[]>;
	setRaw(key: string, value: string): Promise<void>;
	setJson(key: string, value: unknown): Promise<void>;
	remove(key: string): Promise<void>;
	clear(): Promise<void>;
}

interface DashboardStorageService extends StorageService {
	local: DashboardStorageArea;
	session: DashboardStorageArea;
}

export interface CreateDashboardStorageOptions {
	persistentStorage?: StorageLike;
	sessionStorage?: StorageLike;
}

export function createDashboardStorageService(
	options: CreateDashboardStorageOptions = {},
): DashboardStorageService {
	const localStorage = options.persistentStorage ?? createMemoryStorageLike();
	const sessionStorage = options.sessionStorage ?? createMemoryStorageLike();

	return {
		local: createStorageLikeArea(localStorage),
		session: createStorageLikeArea(sessionStorage),
	};
}

function createStorageLikeArea(storage: StorageLike): DashboardStorageArea {
	return {
		async getRaw(key) {
			return storage.getItem(key);
		},
		async setRaw(key, value) {
			storage.setItem(key, value);
		},
		async getJson<T>(key: string) {
			const rawValue = storage.getItem(key);
			if (!rawValue) {
				return null;
			}

			try {
				return JSON.parse(rawValue) as T;
			} catch {
				return null;
			}
		},
		async setJson(key, value) {
			storage.setItem(key, JSON.stringify(value) ?? "null");
		},
		async remove(key) {
			storage.removeItem?.(key);
		},
		async clear() {
			if (typeof storage.clear === "function") {
				storage.clear();
				return;
			}

			for (const key of listStorageKeys(storage)) {
				storage.removeItem?.(key);
			}
		},
		async keys() {
			return listStorageKeys(storage);
		},
	};
}

function listStorageKeys(storage: StorageLike): string[] {
	if (typeof storage.length !== "number" || typeof storage.key !== "function") {
		return [];
	}

	const keys: string[] = [];
	for (let index = 0; index < storage.length; index += 1) {
		const key = storage.key(index);
		if (typeof key === "string") {
			keys.push(key);
		}
	}
	return keys;
}

function createMemoryStorageLike(): StorageLike {
	const values = new Map<string, string>();
	return {
		get length() {
			return values.size;
		},
		getItem(key) {
			return values.get(key) ?? null;
		},
		key(index) {
			return Array.from(values.keys())[index] ?? null;
		},
		setItem(key, value) {
			values.set(key, value);
		},
		clear() {
			values.clear();
		},
		removeItem(key) {
			values.delete(key);
		},
	};
}
