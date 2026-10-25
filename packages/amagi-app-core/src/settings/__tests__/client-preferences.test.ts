// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import { createAppContainer } from "../../app";
import {
	normalizeSpokePreferences,
	SPOKE_ALIAS_LIMIT,
} from "../../spoke/preferences";
import { createMemoryStorageService } from "../../storage";
import { createTestSnapshot, testHostLayer } from "../../testing/host.fixture";
import {
	APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
	defaultClientPreferences,
	defaultClientSettings,
	normalizeClientSettings,
} from "..";

describe("client preferences", () => {
	it("prefers the saved alias, falls back to a prior device name and preserves an explicit clear", () => {
		const stored = { displayAlias: "Desk", spokeName: "Home" };
		expect(
			normalizeSpokePreferences({ ...stored, displayAlias: "" }).spokeAlias,
		).toBe("Home");
		expect(normalizeSpokePreferences(stored).spokeAlias).toBe("Desk");
		expect(normalizeSpokePreferences({ spokeName: "Home" }).spokeAlias).toBe(
			"Home",
		);
		expect(
			normalizeSpokePreferences({ ...stored, spokeAlias: "" }).spokeAlias,
		).toBe("");
	});

	it("fills in what settings stored before them lack", () => {
		expect(
			normalizeClientSettings({
				apiBaseUrl: "http://127.0.0.1:7800",
				enabledAuthSources: ["default"],
				selectedAuthSource: "default",
				logLevel: "info",
			}),
		).toMatchObject(defaultClientPreferences);
	});

	it("restores the connection and log level when preferences are absent", async () => {
		const storageService = createMemoryStorageService();
		await storageService.local.setJson(APP_CORE_CLIENT_SETTINGS_STORAGE_KEY, {
			apiBaseUrl: "http://127.0.0.1:7800/",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "debug",
		});
		const container = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot(),
				storageService,
				settingsInitializer: undefined,
			}),
		);
		onTestFinished(() => container[Symbol.asyncDispose]());
		const { settings } = await container.ready;
		expect(await settings.whenSettingsReady()).toEqual({
			apiBaseUrl: "http://127.0.0.1:7800/",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "debug",
			locale: "system",
			theme: "system",
			density: "comfortable",
			spokeAlias: "",
		});
	});

	it("replaces unknown values and cuts the spoke alias", () => {
		const normalized = normalizeClientSettings({
			...defaultClientSettings("http://127.0.0.1:7800"),
			...({ locale: "fr", theme: "sepia", density: 3 } as object),
			spokeAlias: `  ${"书".repeat(SPOKE_ALIAS_LIMIT + 5)} `,
		});
		expect(normalized).toMatchObject({
			locale: "system",
			theme: "system",
			density: "comfortable",
			spokeAlias: "书".repeat(SPOKE_ALIAS_LIMIT),
		});
		expect(
			normalizeClientSettings({
				...normalized,
				spokeAlias: 7 as unknown as string,
			}).spokeAlias,
		).toBe("");
	});
});
