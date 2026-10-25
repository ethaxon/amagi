import { describe, expect, it } from "vitest";
import { createExtensionStorageService } from "../extension-storage";

describe("extension storage service", () => {
	it("provides raw and json access over local and session storage scopes", async () => {
		const localStorageArea = createBrowserStorageArea();
		const sessionStorageArea = createBrowserStorageArea();
		const storageService = createExtensionStorageService({
			storage: { local: localStorageArea, session: sessionStorageArea },
		});

		await storageService.local.setJson("settings", {
			apiBaseUrl: "http://localhost:7800",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "info",
		});
		await storageService.local.setRaw("auth.token", "persistent-token");
		await storageService.session.setRaw("auth.token", "session-token");

		expect(await storageService.local.getJson("settings")).toEqual({
			apiBaseUrl: "http://localhost:7800",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "info",
		});
		expect(await storageService.local.getRaw("auth.token")).toBe(
			"persistent-token",
		);
		expect(await storageService.session.getRaw("auth.token")).toBe(
			"session-token",
		);
		expect(await storageService.local.keys()).toEqual([
			"settings",
			"auth.token",
		]);
		await storageService.session.clear();
		expect(await storageService.session.keys()).toEqual([]);
		expect(await storageService.local.keys()).toEqual([
			"settings",
			"auth.token",
		]);
	});

	it("uses native getKeys() when available and batch-removes scoped session keys on clear()", async () => {
		const getCalls: unknown[] = [];
		const removeCalls: Array<string | string[]> = [];
		let getKeysCalls = 0;
		const base = createBrowserStorageArea();
		const localStorageArea = {
			...base,
			async get(key?: string | string[] | Record<string, unknown> | null) {
				getCalls.push(key);
				return base.get(key);
			},
			async getKeys() {
				getKeysCalls += 1;
				return Array.from(base.values.keys());
			},
			async remove(keys: string | string[]) {
				removeCalls.push(keys);
				return base.remove(keys);
			},
		};
		const storageService = createExtensionStorageService({
			storage: { local: localStorageArea },
		});

		await storageService.local.setRaw("keep", "1");
		await storageService.session.setRaw("a", "1");
		await storageService.session.setRaw("b", "2");

		expect(await storageService.session.keys()).toEqual(["a", "b"]);
		expect(getKeysCalls).toBe(1);
		expect(getCalls).toEqual([]);

		await storageService.session.clear();
		expect(removeCalls).toEqual([
			["amagi.extension.session.a", "amagi.extension.session.b"],
		]);
		expect(await storageService.session.keys()).toEqual([]);
		expect(await storageService.local.getRaw("keep")).toBe("1");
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
		async clear() {
			values.clear();
		},
		async remove(keys: string | string[]) {
			for (const key of Array.isArray(keys) ? keys : [keys]) {
				values.delete(key);
			}
		},
	};
}
