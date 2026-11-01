export interface StorageArea {
	getRaw(key: string): Promise<string | null | undefined>;
	setRaw(key: string, value: string): Promise<void>;
	getJson<T>(key: string): Promise<T | null | undefined>;
	setJson(key: string, value: unknown): Promise<void>;
	remove(key: string): Promise<void>;
	removeMany?(keys: string[]): Promise<void>;
	clear(): Promise<void>;
	keys(): Promise<string[]>;
}

export interface StorageCapabilities {
	/** One private memory area per JavaScript realm, supplied by the host. */
	readonly realm: StorageArea;
	readonly local: StorageArea | null;
	/** Shared sessions must be memory-only and accessible across host surfaces. */
	readonly session: {
		readonly area: StorageArea;
		readonly shared: boolean;
	} | null;
}

export interface StorageService {
	/** Host-local data that may outlive a browser session. */
	readonly local: StorageArea;
	/** Session-scoped data. Fall back to memory only. Sharing across surfaces is optional. */
	readonly session: StorageArea;
	/** The same session area when cross-surface sharing is guaranteed. */
	readonly sharedSession: StorageArea | null;
	/** Memory private to this JavaScript realm. Independent of both host storage areas. */
	readonly realm: StorageArea;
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

/** Keep the root private so clearing any fallback leaves the other areas intact. */
export function createStorageService({
	realm: memory,
	local,
	session,
}: StorageCapabilities): StorageService {
	return {
		realm: createScopedStorageArea({ area: memory, prefix: "realm." }),
		local: local ?? createScopedStorageArea({ area: memory, prefix: "local." }),
		session:
			session?.area ??
			createScopedStorageArea({ area: memory, prefix: "session." }),
		sharedSession: session?.shared ? session.area : null,
	};
}

export function createMemoryStorageService(): StorageService {
	return createStorageService({
		realm: createMemoryStorageArea(),
		local: null,
		session: null,
	});
}

/** Listing and clearing are confined to the same prefix as reads and writes. */
export function createScopedStorageArea({
	area,
	prefix,
}: {
	area: StorageArea;
	prefix: string;
}): StorageArea {
	const keys = async () =>
		(await area.keys()).filter((key) => key.startsWith(prefix));
	return {
		getRaw: (key) => area.getRaw(prefix + key),
		setRaw: (key, value) => area.setRaw(prefix + key, value),
		getJson: (key) => area.getJson(prefix + key),
		setJson: (key, value) => area.setJson(prefix + key, value),
		remove: (key) => area.remove(prefix + key),
		async clear() {
			const scoped = await keys();
			if (!scoped.length) return;
			if (area.removeMany) return area.removeMany(scoped);
			await Promise.all(scoped.map((key) => area.remove(key)));
		},
		async keys() {
			return (await keys()).map((key) => key.slice(prefix.length));
		},
	};
}
