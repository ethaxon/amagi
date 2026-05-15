import { describe, expect, it } from "vitest";

import {
	BrowserAvailability,
	type BrowserDetectionAdapter,
	DetectionSource,
	getConfiguredProjects,
	HarnessBrowserName,
} from "../e2e/support/browser-harness";

describe("dashboard browser harness", () => {
	it("detects an available managed browser", () => {
		const projects = getConfiguredProjects(
			{ requestedBrowserNames: ["chromium"] },
			createDetectionAdapter({
				managedPaths: { chromium: "/pw/chromium" },
				existingPaths: ["/pw/chromium"],
			}),
		);

		expect(projects).toEqual([
			{
				browserName: HarnessBrowserName.Chromium,
				availability: BrowserAvailability.Available,
				executablePath: "/pw/chromium",
				detectionSource: DetectionSource.PlaywrightManaged,
			},
		]);
	});

	it("fails explicit missing executable overrides instead of silently skipping", () => {
		expect(() =>
			getConfiguredProjects(
				{ requestedBrowserNames: ["firefox"] },
				createDetectionAdapter({
					env: {
						AMAGI_PLAYWRIGHT_FIREFOX_EXECUTABLE_PATH: "/missing/firefox",
					},
				}),
			),
		).toThrow(
			'Requested Dashboard e2e browser "firefox" is unavailable: AMAGI_PLAYWRIGHT_FIREFOX_EXECUTABLE_PATH points to a missing executable: /missing/firefox',
		);
	});

	it("blocks WebKit on unsupported Linux hosts unless explicitly included", () => {
		const adapter = createDetectionAdapter({
			managedPaths: { webkit: "/pw/webkit" },
			existingPaths: ["/pw/webkit"],
			osReleaseText: "ID=arch\nID_LIKE=arch\n",
			platform: "linux",
		});

		expect(() =>
			getConfiguredProjects({ requestedBrowserNames: ["webkit"] }, adapter),
		).toThrow('Requested Dashboard e2e browser "webkit" is blocked:');

		expect(
			getConfiguredProjects(
				{ requestedBrowserNames: ["webkit"], includeBlocked: true },
				adapter,
			),
		).toMatchObject([
			{
				browserName: HarnessBrowserName.Webkit,
				availability: BrowserAvailability.Blocked,
			},
		]);
	});

	it("rejects unknown requested browser names", () => {
		expect(() =>
			getConfiguredProjects(
				{ requestedBrowserNames: ["opera"] },
				createDetectionAdapter({}),
			),
		).toThrow(
			'Unknown Dashboard e2e browser "opera". Expected one of: chromium, firefox, webkit.',
		);
	});
});

function createDetectionAdapter(options: {
	env?: Record<string, string | undefined>;
	existingPaths?: string[];
	managedPaths?: Partial<Record<HarnessBrowserName, string>>;
	osReleaseText?: string;
	platform?: NodeJS.Platform;
}): BrowserDetectionAdapter {
	const existingPaths = new Set(options.existingPaths ?? []);
	return {
		env: options.env ?? {},
		platform: options.platform ?? "darwin",
		existsSync(path) {
			return existingPaths.has(path);
		},
		readOsRelease() {
			return options.osReleaseText;
		},
		resolveManagedExecutablePath(browserName) {
			return options.managedPaths?.[browserName];
		},
	};
}
