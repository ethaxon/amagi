import { defineConfig } from "vitest/config";
import { WxtVitest } from "wxt/testing/vitest-plugin";

export default defineConfig({
	plugins: [WxtVitest()],
	resolve: {
		conditions: ["monorepo-tsc"],
	},
	test: {
		environment: "node",
		include: ["test/wxt/**/*.{test.ts,test.tsx}"],
		testTimeout: 15_000,
	},
});
