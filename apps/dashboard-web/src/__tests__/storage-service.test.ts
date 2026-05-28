import { describe, expect, it } from "vitest";
import { createDashboardStorageService } from "../infra/storage/service";

describe("dashboard storage service", () => {
	it("provides raw and json access over local and session storage scopes", async () => {
		const persistentStorage = createStorageLike();
		const sessionStorage = createStorageLike();
		const storageService = createDashboardStorageService({
			persistentStorage,
			sessionStorage,
		});

		await storageService.local.setJson("settings", {
			apiBaseUrl: "https://amagi.example.com",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "info",
		});
		await storageService.local.setRaw("auth.token", "persistent-token");
		await storageService.session.setRaw("auth.token", "session-token");

		expect(await storageService.local.getJson("settings")).toEqual({
			apiBaseUrl: "https://amagi.example.com",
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

function createStorageLike() {
	const values = new Map<string, string>();
	return {
		getItem(key: string) {
			return values.get(key) ?? null;
		},
		setItem(key: string, value: string) {
			values.set(key, value);
		},
		clear() {
			values.clear();
		},
		key(index: number) {
			return Array.from(values.keys())[index] ?? null;
		},
		get length() {
			return values.size;
		},
		removeItem(key: string) {
			values.delete(key);
		},
	};
}
