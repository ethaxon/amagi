import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";
import { WxtVitest } from "wxt/testing/vitest-plugin";

export default defineConfig({
	plugins: [solid(), WxtVitest()],
	resolve: {
		conditions: ["monorepo-tsc", "development", "browser"],
	},
	test: {
		environment: "node",
		include: ["tests/integration/**/*.{test.ts,test.tsx}"],
		testTimeout: 15_000,
	},
});
