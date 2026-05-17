import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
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
			target: "react",
			autoCodeSplitting: true,
		}),
		tailwindcss(),
		react(),
	],
	server: {
		port: 4174,
	},
});
