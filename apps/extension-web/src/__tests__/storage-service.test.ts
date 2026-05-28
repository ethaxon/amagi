import { describe, expect, it } from "vitest";
import { createExtensionStorageService } from "../infra/storage/service";

describe("extension storage service", () => {
	it("provides raw and json access over local and session storage scopes", async () => {
		const localStorageArea = createBrowserStorageArea();
		const sessionStorageArea = createBrowserStorageArea();
		const storageService = createExtensionStorageService({
			storage: { local: localStorageArea, session: sessionStorageArea },
		} as never);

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
