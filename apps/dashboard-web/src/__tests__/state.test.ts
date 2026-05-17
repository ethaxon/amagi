import { describe, expect, it } from "vitest";

import {
	DASHBOARD_CLIENT_SETTINGS_STORAGE_KEY,
	LEGACY_DASHBOARD_CONNECTION_STORAGE_KEY,
	loadDashboardClientSettings,
	saveDashboardClientSettings,
	validateDashboardClientSettings,
} from "../state";

describe("dashboard client settings state", () => {
	it("normalizes a valid localhost dev config into ClientSettingsV1", () => {
		expect(
			validateDashboardClientSettings({
				apiBaseUrl: " http://127.0.0.1:7800 ",
				enabledAuthSources: [" default "],
				selectedAuthSource: " default ",
				logLevel: "debug",
			}),
		).toEqual({
			isValid: true,
			settings: {
				apiBaseUrl: "http://127.0.0.1:7800",
				enabledAuthSources: ["default"],
				selectedAuthSource: "default",
				logLevel: "debug",
			},
			connection: {
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
			},
		});
	});

	it("rejects an invalid remote http dev config", () => {
		expect(
			validateDashboardClientSettings({
				apiBaseUrl: "http://example.com:7800",
				enabledAuthSources: ["default"],
				selectedAuthSource: "default",
				logLevel: "info",
			}),
		).toEqual({
			isValid: false,
			message:
				"API Base URL must use https://, http://localhost, or http://127.0.0.1.",
		});
	});

	it("rejects missing API base URL and enabled auth sources", () => {
		expect(
			validateDashboardClientSettings({
				apiBaseUrl: " ",
				enabledAuthSources: ["default"],
				selectedAuthSource: "default",
				logLevel: "info",
			}),
		).toEqual({
			isValid: false,
			message: "API Base URL is required.",
		});

		expect(
			validateDashboardClientSettings({
				apiBaseUrl: "http://127.0.0.1:7800",
				enabledAuthSources: [],
				selectedAuthSource: null,
				logLevel: "info",
			}),
		).toEqual({
			isValid: false,
			message: "Enable at least one auth source before continuing.",
		});
	});

	it("round-trips ClientSettingsV1 through storage", () => {
		const storage = new Map<string, string>();
		const storageLike = {
			getItem(key: string) {
				return storage.get(key) ?? null;
			},
			setItem(key: string, value: string) {
				storage.set(key, value);
			},
		};

		saveDashboardClientSettings(storageLike, {
			apiBaseUrl: "https://amagi.example.com",
			enabledAuthSources: ["default", "github"],
			selectedAuthSource: "github",
			logLevel: "trace",
		});

		expect(storage.has(DASHBOARD_CLIENT_SETTINGS_STORAGE_KEY)).toBe(true);
		expect(loadDashboardClientSettings(storageLike)).toEqual({
			apiBaseUrl: "https://amagi.example.com",
			enabledAuthSources: ["default", "github"],
			selectedAuthSource: "github",
			logLevel: "trace",
		});
	});

	it("falls back to defaults when storage is missing or corrupted", () => {
		expect(loadDashboardClientSettings(undefined)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7800",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "info",
		});

		expect(
			loadDashboardClientSettings({
				getItem() {
					return "{not-json";
				},
				setItem() {
					throw new Error("not used");
				},
			}),
		).toEqual({
			apiBaseUrl: "http://127.0.0.1:7800",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "info",
		});
	});

	it("migrates the legacy dev connection record into ClientSettingsV1", () => {
		const storage = new Map<string, string>([
			[
				LEGACY_DASHBOARD_CONNECTION_STORAGE_KEY,
				JSON.stringify({
					apiBaseUrl: "http://127.0.0.1:7800",
					oidcSource: "default",
					devBearerToken: "legacy-token",
				}),
			],
		]);
		const storageLike = {
			getItem(key: string) {
				return storage.get(key) ?? null;
			},
			setItem(key: string, value: string) {
				storage.set(key, value);
			},
		};

		expect(loadDashboardClientSettings(storageLike)).toEqual({
			apiBaseUrl: "http://127.0.0.1:7800",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "info",
		});
	});
});
