import path from "node:path";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		tanstackRouter({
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
		}),
		tailwindcss(),
		solid(),
	],
	server: {
		port: 4174,
	},
});
