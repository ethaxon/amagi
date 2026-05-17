import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

import { getConfiguredProjects } from "./e2e/support/browser-harness.js";
import {
	apiBaseUrl,
	dashboardBaseUrl,
	dashboardPort,
	dexIssuerUrl,
} from "./e2e/support/constants.js";

const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
const dashboardRoot = import.meta.dirname;
const requestedBrowserNames = (
	process.env.AMAGI_DASHBOARD_E2E_BROWSERS ?? "chromium"
)
	.split(",")
	.map((name) => name.trim())
	.filter(Boolean);
const configuredProjects = getConfiguredProjects({
	includeBlocked: process.env.PLAYWRIGHT_INCLUDE_BLOCKED_PROJECTS === "1",
	requestedBrowserNames,
});

if (configuredProjects.length === 0) {
	throw new Error(
		[
			"Dashboard e2e tests require at least one available Playwright browser.",
			"Run `just setup-playwright` or set AMAGI_PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH / AMAGI_PLAYWRIGHT_FIREFOX_EXECUTABLE_PATH / AMAGI_PLAYWRIGHT_WEBKIT_EXECUTABLE_PATH.",
		].join(" "),
	);
}

export default defineConfig({
	testDir: "./e2e",
	fullyParallel: false,
	workers: 1,
	timeout: 120_000,
	expect: {
		timeout: 15_000,
	},
	use: {
		baseURL: dashboardBaseUrl,
		trace: "retain-on-failure",
		screenshot: "only-on-failure",
		video: "retain-on-failure",
	},
	projects: configuredProjects.map(
		(project: (typeof configuredProjects)[number]) => ({
			name: project.browserName,
			use: {
				browserName: project.browserName,
				launchOptions: project.executablePath
					? { executablePath: project.executablePath }
					: undefined,
			},
		}),
	),
	webServer: [
		{
			command: "node ./e2e/support/start-devdeps.mjs",
			cwd: dashboardRoot,
			name: "Amagi Dev Dependencies",
			url: `${dexIssuerUrl}/.well-known/openid-configuration`,
			reuseExistingServer: !process.env.CI,
			timeout: 120_000,
			stdout: "pipe",
			stderr: "pipe",
			gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
		},
		{
			command:
				"cargo run --manifest-path apps/api-server/Cargo.toml -- --config dev/amagi.config.local.toml",
			cwd: repositoryRoot,
			name: "Amagi API",
			url: `${apiBaseUrl}/readyz`,
			reuseExistingServer: !process.env.CI,
			timeout: 180_000,
			stdout: "pipe",
			stderr: "pipe",
			gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
		},
		{
			command: `pnpm exec vite dev --host 127.0.0.1 --port ${dashboardPort} --strictPort`,
			cwd: dashboardRoot,
			name: "Dashboard Web",
			url: dashboardBaseUrl,
			reuseExistingServer: !process.env.CI,
			timeout: 120_000,
			stdout: "pipe",
			stderr: "pipe",
			gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
		},
	],
});
