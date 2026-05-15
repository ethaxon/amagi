import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type BrowserContext, test as base, chromium } from "@playwright/test";

export const extensionPath = path.resolve(
	import.meta.dirname,
	"../.output/chrome-mv3",
);

export const test = base.extend<{
	context: BrowserContext;
	extensionId: string;
}>({
	context: async ({ browserName: _browserName }, use) => {
		const manifestPath = path.join(extensionPath, "manifest.json");
		if (!fs.existsSync(manifestPath)) {
			throw new Error(
				`Chrome MV3 build output is missing at ${manifestPath}. Run \`pnpm --dir apps/extension-web build:chrome\` first.`,
			);
		}

		const userDataDir = fs.mkdtempSync(
			path.join(os.tmpdir(), "amagi-extension-e2e-"),
		);
		let context: BrowserContext | undefined;
		try {
			context = await chromium.launchPersistentContext(userDataDir, {
				channel: "chromium",
				args: [
					`--disable-extensions-except=${extensionPath}`,
					`--load-extension=${extensionPath}`,
				],
			});
			await use(context);
		} catch (error) {
			if (
				error instanceof Error &&
				error.message.includes("Executable doesn't exist")
			) {
				throw new Error(
					`${error.message}\nRun \`just setup-playwright\` and retry.`,
				);
			}
			throw error;
		} finally {
			await context?.close();
			fs.rmSync(userDataDir, { recursive: true, force: true });
		}
	},
	extensionId: async ({ context }, use) => {
		const serviceWorker =
			context.serviceWorkers()[0] ??
			(await context.waitForEvent("serviceworker", { timeout: 15_000 }));
		await use(new URL(serviceWorker.url()).host);
	},
});

export const expect = test.expect;
