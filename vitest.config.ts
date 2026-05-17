import { defineConfig } from "vitest/config";

const ciTestTimeoutMs = 15_000;
const isCi = process.env.CI === "true" || process.env.GITHUB_ACTIONS === "true";

export default defineConfig({
	resolve: {
		conditions: ["monorepo-tsc"],
	},
	test: {
		environment: "node",
		include: [
			"apps/**/__tests__/**/*.{ts,tsx}",
			"packages/**/__tests__/**/*.{ts,tsx}",
			"!**/node_modules/**",
			"!**/dist/**",
			"!**/dist-tsc/**",
		],
		testTimeout: isCi ? ciTestTimeoutMs : undefined,
	},
});
