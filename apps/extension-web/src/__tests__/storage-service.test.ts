import { describe, expect, it } from "vitest";
import { createExtensionStorageService } from "../infra/storage/service";

describe("extension storage service", () => {
	it("uses distinct namespace prefixes for persistent and session record stores", async () => {
		const storageArea = createBrowserStorageArea();
		const storageService = createExtensionStorageService({
			storage: { local: storageArea },
		} as never);

		const persistentStore =
			storageService.createPersistentRecordStore("auth.default");
		const sessionStore =
			storageService.createSessionRecordStore("auth.default");
		await persistentStore.set("token", "persistent-token");
		await sessionStore.set("token", "session-token");

		expect(await persistentStore.get("token")).toBe("persistent-token");
		expect(await sessionStore.get("token")).toBe("session-token");
		expect(
			storageArea.values.get("amagi.extension.auth.default.persistent.token"),
		).toBe("persistent-token");
		expect(
			storageArea.values.get("amagi.extension.auth.default.session.token"),
		).toBe("session-token");
	});
});

function createBrowserStorageArea() {
	const values = new Map<string, unknown>();
	return {
		values,
		async get(key?: string | string[] | Record<string, unknown> | null) {
			if (typeof key === "string") {
				return { [key]: values.get(key) };
			}

			if (Array.isArray(key)) {
				return Object.fromEntries(
					key.map((entry) => [entry, values.get(entry)]),
				);
			}

			if (!key || typeof key !== "object") {
				return Object.fromEntries(values.entries());
			}

			return Object.fromEntries(
				Object.keys(key).map((entry) => [entry, values.get(entry)]),
			);
		},
		async set(items: Record<string, unknown>) {
			for (const [key, value] of Object.entries(items)) {
				values.set(key, value);
			}
		},
		async remove(keys: string | string[]) {
			for (const key of Array.isArray(keys) ? keys : [keys]) {
				values.delete(key);
			}
		},
	};
}
