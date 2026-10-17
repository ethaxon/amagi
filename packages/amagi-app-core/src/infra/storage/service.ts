export interface StorageArea {
	getRaw(key: string): Promise<string | null | undefined>;
	setRaw(key: string, value: string): Promise<void>;
	getJson<T>(key: string): Promise<T | null | undefined>;
	setJson(key: string, value: unknown): Promise<void>;
	remove(key: string): Promise<void>;
	clear(): Promise<void>;
	keys(): Promise<string[]>;
}

export interface StorageService {
	local: StorageArea;
	session: StorageArea;
}

export function createMemoryStorageArea(): StorageArea {
	const values = new Map<string, string>();

	return {
		async getRaw(key) {
			return values.get(key) ?? null;
		},
		async setRaw(key, value) {
			values.set(key, value);
		},
		async getJson<T>(key: string) {
			const rawValue = values.get(key);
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
			values.set(key, JSON.stringify(value) ?? "null");
		},
		async remove(key) {
			values.delete(key);
		},
		async clear() {
			values.clear();
		},
		async keys() {
			return Array.from(values.keys());
		},
	};
}

export function createMemoryStorageService(): StorageService {
	return {
		local: createMemoryStorageArea(),
		session: createMemoryStorageArea(),
	};
}
