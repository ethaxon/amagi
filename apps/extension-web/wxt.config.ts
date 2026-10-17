import fs from "node:fs";
import { platform } from "node:os";
import path from "node:path";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import type { AutoIconsOptions } from "@wxt-dev/auto-icons";
import { defineConfig, type UserConfig } from "wxt";

const platformName = platform();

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
	vite: () => ({
		plugins: [...createAppCoreRouterPlugins(), solid(), tailwindcss()],
	}),
	hooks: {
		"build:before": () => {
			if (!fs.existsSync(path.join(import.meta.dirname, ".wxt/chrome-data"))) {
				fs.mkdirSync(path.join(import.meta.dirname, ".wxt/chrome-data"), {
					recursive: true,
				});
			}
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
	manifest: () => ({
		name: "Amagi",
		description: "Manual bookmark sync shell for Amagi.",
		permissions: ["bookmarks", "storage"],
		host_permissions: ["http://localhost/*", "http://127.0.0.1/*"],
		web_accessible_resources: [
			{
				resources: ["options.html"],
				matches: ["http://localhost/*", "http://127.0.0.1/*"],
			},
		],
	}),
	suppressWarnings: {
		firefoxDataCollection: false,
	},
	webExt: {
		// https://wxt.dev/guide/essentials/config/browser-startup.html#persist-data
		...(platformName === "win32"
			? {
					chromiumProfile: path.resolve(".wxt/chrome-data"),
					keepProfileChanges: true,
				}
			: {
					chromiumArgs: ["--user-data-dir=./.wxt/chrome-data"],
				}),
	},
} satisfies UserConfig & {
	autoIcons?: AutoIconsOptions;
});
