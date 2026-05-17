import { describe, expect, it } from "vitest";

import {
	defaultExtensionConfig,
	loadExtensionConfig,
	selectedOidcSource,
	validateExtensionConfig,
} from "../extension/state";

describe("validateExtensionConfig", () => {
	it("accepts localhost development URLs and normalizes whitespace", () => {
		expect(
			validateExtensionConfig({
				apiBaseUrl: " http://127.0.0.1:7800 ",
				enabledAuthSources: [" default "],
				selectedAuthSource: " default ",
				logLevel: "info",
			}),
		).toEqual({
			isValid: true,
			config: {
				apiBaseUrl: "http://127.0.0.1:7800",
				enabledAuthSources: ["default"],
				selectedAuthSource: "default",
				logLevel: "info",
			},
		});
	});

	it("accepts https self-hosted URLs", () => {
		const result = validateExtensionConfig({
			apiBaseUrl: "https://amagi.example.com",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "info",
		});
		expect(result).toMatchObject({ isValid: true });
	});

	it("rejects non-local http URLs", () => {
		expect(
			validateExtensionConfig({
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

	it("rejects when no auth source is enabled", () => {
		expect(
			validateExtensionConfig({
				apiBaseUrl: "http://localhost:7800",
				enabledAuthSources: ["   "],
				selectedAuthSource: null,
				logLevel: "info",
			}),
		).toEqual({
			isValid: false,
			message: "At least one auth source must be enabled.",
		});
	});

	it("falls back to first enabled source when selectedAuthSource is not enabled", () => {
		const result = validateExtensionConfig({
			apiBaseUrl: "http://localhost:7800",
			enabledAuthSources: ["dex", "google"],
			selectedAuthSource: "missing",
			logLevel: "info",
		});
		expect(result).toEqual({
			isValid: true,
			config: {
				apiBaseUrl: "http://localhost:7800",
				enabledAuthSources: ["dex", "google"],
				selectedAuthSource: "dex",
				logLevel: "info",
			},
		});
	});
});

describe("loadExtensionConfig", () => {
	it("returns defaults when no value is stored", async () => {
		const storage = {
			async get() {
				return {} as Record<string, unknown>;
			},
		};
		await expect(loadExtensionConfig(storage)).resolves.toEqual(
			defaultExtensionConfig,
		);
	});

	it("migrates legacy oidcSource field and drops devBearerToken", async () => {
		const storage = {
			async get() {
				return {
					"amagi.extension.config": {
						apiBaseUrl: "https://example.invalid",
						oidcSource: "legacy",
						devBearerToken: "must-be-dropped",
					},
				} as Record<string, unknown>;
			},
		};
		await expect(loadExtensionConfig(storage)).resolves.toEqual({
			apiBaseUrl: "https://example.invalid",
			enabledAuthSources: ["legacy"],
			selectedAuthSource: "legacy",
			logLevel: "info",
		});
	});
});

describe("selectedOidcSource", () => {
	it("prefers selectedAuthSource when set", () => {
		expect(
			selectedOidcSource({
				apiBaseUrl: "http://localhost",
				enabledAuthSources: ["a", "b"],
				selectedAuthSource: "b",
				logLevel: "info",
			}),
		).toBe("b");
	});

	it("falls back to the first enabled source", () => {
		expect(
			selectedOidcSource({
				apiBaseUrl: "http://localhost",
				enabledAuthSources: ["a", "b"],
				selectedAuthSource: null,
				logLevel: "info",
			}),
		).toBe("a");
	});
});
