import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	resolve: {
		alias: {
			"@ethaxon/amagi-auth-client/web": path.resolve(
				import.meta.dirname,
				"../../packages/amagi-auth-client/src/web.ts",
			),
			"@ethaxon/amagi-auth-client": path.resolve(
				import.meta.dirname,
				"../../packages/amagi-auth-client/src/index.ts",
			),
			"@ethaxon/amagi-bookmark-ui": path.resolve(
				import.meta.dirname,
				"../../packages/amagi-bookmark-ui/src/index.ts",
			),
		},
	},
	plugins: [tailwindcss(), react()],
	server: {
		port: 4174,
	},
});
