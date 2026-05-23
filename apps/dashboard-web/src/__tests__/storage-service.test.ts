import { describe, expect, it } from "vitest";
import { createDashboardStorageService } from "../infra/storage/service";

describe("dashboard storage service", () => {
	it("separates settings persistence from session and persistent record scopes", async () => {
		const persistentStorage = createStorageLike();
		const sessionStorage = createStorageLike();
		const storageService = createDashboardStorageService({
			persistentStorage,
			sessionStorage,
		});

		storageService.saveSettings({
			apiBaseUrl: "https://amagi.example.com",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "info",
		});

		const persistentStore =
			storageService.createPersistentRecordStore("auth.default");
		const sessionStore =
			storageService.createSessionRecordStore("auth.default");
		await persistentStore.set("token", "persistent-token");
		await sessionStore.set("token", "session-token");

		expect(storageService.loadSettings()).toEqual({
			apiBaseUrl: "https://amagi.example.com",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "info",
		});
		expect(await persistentStore.get("token")).toBe("persistent-token");
		expect(await sessionStore.get("token")).toBe("session-token");
		expect(await sessionStore.take?.("token")).toBe("session-token");
		expect(await sessionStore.get("token")).toBeNull();
		expect(await persistentStore.get("token")).toBe("persistent-token");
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
		removeItem(key: string) {
			values.delete(key);
		},
	};
}
