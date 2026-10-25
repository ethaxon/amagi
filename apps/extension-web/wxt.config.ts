import fs from "node:fs";
import path from "node:path";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import type { AutoIconsOptions } from "@wxt-dev/auto-icons";
import { defineConfig, type UserConfig } from "wxt";

const chromeProfileDir = path.resolve(
	import.meta.dirname,
	".wxt/chrome-for-testing-data",
);

function createAppCoreRouterPlugins() {
	const plugin = tanstackRouter({
		routesDirectory: path.resolve(
			import.meta.dirname,
			"../../packages/amagi-app-core/src/routes",
		),
		generatedRouteTree: path.resolve(
			import.meta.dirname,
			"../../packages/amagi-app-core/src/routeTree.gen.ts",
		),
		routeFileIgnorePrefix: "-",
		target: "solid",
		autoCodeSplitting: true,
	});

	const plugins = Array.isArray(plugin) ? plugin : [plugin];
	return plugins.map((entry) =>
		typeof entry === "object" && entry !== null
			? { ...entry, enforce: "pre" as const }
			: entry,
	);
}

export default defineConfig({
	modules: ["@wxt-dev/auto-icons"],
	// Automatic imports can turn local identifiers in shared packages into WXT dependencies.
	imports: false,
	vite: () => ({
		plugins: [...createAppCoreRouterPlugins(), solid(), tailwindcss()],
	}),
	hooks: {
		// WXT 0.20 still passes its presets to the Vite transform with imports disabled.
		"config:resolved": ({ config }) => {
			config.imports.presets = [];
		},
		"build:before": async ({ config }) => {
			// This file is also loaded for prepare and production builds. Chrome
			// for Testing is only the browser that serves the extension in dev.
			if (config.command !== "serve" || config.browser !== "chrome") return;
			fs.mkdirSync(chromeProfileDir, { recursive: true });
			const { chromium } = await import("playwright");
			config.runnerConfig.config.binaries = {
				...config.runnerConfig.config.binaries,
				chrome: chromium.executablePath(),
			};
			config.runnerConfig.config.chromiumProfile = chromeProfileDir;
			config.runnerConfig.config.keepProfileChanges = true;
		},
	},
	autoIcons: {
		enabled: true,
		developmentIndicator: "overlay",
		baseIconPath: path.resolve(
			import.meta.dirname,
			"../../assets/icons/cel/icon-1024.png",
		),
	},
	manifest: ({ browser }) => ({
		name: "Amagi",
		description: "Manage and sync bookmarks with Amagi.",
		...(browser === "firefox" && {
			browser_specific_settings: {
				gecko: {
					strict_min_version: "140.0",
					data_collection_permissions: {
						// Sign-in, bookmark sync and saving a selected page or link.
						required: [
							"authenticationInfo",
							"bookmarksInfo",
							"browsingActivity",
							"websiteContent",
						],
					},
				},
				gecko_android: { strict_min_version: "142.0" },
			},
		}),
		// `tabs` reads the address of a tab the person chooses to save.
		// `alarms` wakes scheduled scans and optional automatic sync.
		permissions: ["bookmarks", "storage", "tabs", "contextMenus", "alarms"],
		host_permissions: ["http://localhost/*", "http://127.0.0.1/*"],
		// Granted one host at a time, when a self-hosted address is set.
		optional_host_permissions: ["https://*/*"],
		web_accessible_resources: [
			{
				resources: ["options.html"],
				matches: ["http://localhost/*", "http://127.0.0.1/*", "https://*/*"],
			},
		],
	}),
} satisfies UserConfig & {
	autoIcons?: AutoIconsOptions;
});
