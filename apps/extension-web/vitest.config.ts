import path from "node:path";
import { defineConfig } from "vitest/config";
import { WxtVitest } from "wxt/testing/vitest-plugin";

const projectRoot = path.resolve(import.meta.dirname, "../..");

export default defineConfig({
	plugins: [WxtVitest()],
	resolve: {
		conditions: ["monorepo-tsc"],
		alias: [
			{
				find: "@ethaxon/amagi-bookmark-ui",
				replacement: path.resolve(
					projectRoot,
					"packages/amagi-bookmark-ui/src/index.ts",
				),
			},
		],
	},
	test: {
		environment: "node",
		include: ["test/wxt/**/*.{test.ts,test.tsx}"],
		testTimeout: 15_000,
	},
});
