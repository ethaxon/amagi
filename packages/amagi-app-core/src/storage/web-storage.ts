import type { StorageArea } from "./service";

export function createStorageAreaForWeb(storage: Storage): StorageArea {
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
			storage.removeItem(key);
		},
		async clear() {
			storage.clear();
		},
		async keys() {
			const keys: string[] = [];
			for (let index = 0; index < storage.length; index++) {
				const key = storage.key(index);
				if (key !== null) keys.push(key);
			}
			return keys;
		},
	};
}
