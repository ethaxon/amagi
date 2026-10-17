import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

const ciTestTimeoutMs = 15_000;
const isCi = process.env.CI === "true" || process.env.GITHUB_ACTIONS === "true";

export default defineConfig({
	plugins: [solid()],
	resolve: {
		conditions: ["monorepo-tsc", "development", "browser"],
	},
	test: {
		environment: "node",
		include: [
			"apps/**/__tests__/**/*.{ts,tsx}",
			"packages/**/__tests__/**/*.{ts,tsx}",
		],
		exclude: [
			"**/node_modules/**",
			"**/dist/**",
			"**/dist-tsc/**",
			"packages/amagi-app-core/src/__tests__/host-fixtures.ts",
		],
		testTimeout: isCi ? ciTestTimeoutMs : undefined,
	},
});
