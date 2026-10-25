import { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "@ethaxon/amagi-app-core/settings";
import { createMemoryStorageService } from "@ethaxon/amagi-app-core/storage";
import { describe, expect, it } from "vitest";
import { loadBackgroundConnection } from "../connection";

describe("background settings", () => {
	it("uses the foreground connection selection and normalization", async () => {
		const storage = createMemoryStorageService();
		await storage.local.setJson(APP_CORE_CLIENT_SETTINGS_STORAGE_KEY, {
			apiBaseUrl: " https://amagi.example.org ",
			enabledAuthSources: [" work ", "work"],
			selectedAuthSource: "missing",
		});
		await expect(loadBackgroundConnection(storage)).resolves.toMatchObject({
			apiBaseUrl: "https://amagi.example.org/",
			enabledAuthSources: ["work"],
			selectedAuthSource: "work",
		});
	});
	it("does not connect to a development server before setup", async () => {
		await expect(
			loadBackgroundConnection(createMemoryStorageService()),
		).rejects.toThrow("API Base URL is required");
	});
	it("never replaces an explicitly empty source list with a development login", async () => {
		const storage = createMemoryStorageService();
		await storage.local.setJson(APP_CORE_CLIENT_SETTINGS_STORAGE_KEY, {
			apiBaseUrl: "https://example.org",
			enabledAuthSources: [],
			selectedAuthSource: null,
		});
		await expect(loadBackgroundConnection(storage)).rejects.toThrow(
			"At least one auth source",
		);
	});
});
