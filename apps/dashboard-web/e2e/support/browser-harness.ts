import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export const BrowserAvailability = {
	Available: "available",
	Blocked: "blocked",
	Unavailable: "unavailable",
} as const;

export type BrowserAvailability =
	(typeof BrowserAvailability)[keyof typeof BrowserAvailability];

export const DetectionSource = {
	EnvironmentOverride: "environment_override",
	PlaywrightManaged: "playwright_managed",
	SystemExecutable: "system_executable",
} as const;

export type DetectionSource =
	(typeof DetectionSource)[keyof typeof DetectionSource];

export const HarnessBrowserName = {
	Chromium: "chromium",
	Firefox: "firefox",
	Webkit: "webkit",
} as const;

export type HarnessBrowserName =
	(typeof HarnessBrowserName)[keyof typeof HarnessBrowserName];

export interface BrowserCapability {
	browserName: HarnessBrowserName;
	availability: BrowserAvailability;
	executablePath?: string;
	detectionSource?: DetectionSource;
	reason?: string;
}

export interface BrowserDetectionAdapter {
	env?: Record<string, string | undefined>;
	platform?: NodeJS.Platform;
	containerId?: string | undefined;
	distroboxEnterPath?: string | undefined;
	existsSync(path: string): boolean;
	readOsRelease(): string | undefined;
	resolveManagedExecutablePath(
		browserName: HarnessBrowserName,
	): string | undefined;
}

const browserExecutableOverrideEnv = {
	[HarnessBrowserName.Chromium]: "AMAGI_PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH",
	[HarnessBrowserName.Firefox]: "AMAGI_PLAYWRIGHT_FIREFOX_EXECUTABLE_PATH",
	[HarnessBrowserName.Webkit]: "AMAGI_PLAYWRIGHT_WEBKIT_EXECUTABLE_PATH",
} as const satisfies Record<HarnessBrowserName, string>;

const systemBrowserCandidatePaths = {
	[HarnessBrowserName.Chromium]: [
		"/sbin/chromium",
		"/usr/bin/chromium",
		"/usr/bin/chromium-browser",
		"/usr/bin/google-chrome",
		"/usr/bin/google-chrome-stable",
	],
	[HarnessBrowserName.Firefox]: [
		"/usr/bin/firefox",
		"/usr/bin/firefox-developer-edition",
		"/bin/firefox",
	],
	[HarnessBrowserName.Webkit]: [],
} as const satisfies Record<HarnessBrowserName, readonly string[]>;

export function getConfiguredProjects(
	options?: {
		includeBlocked?: boolean;
		requestedBrowserNames?: string[];
	},
	adapter = defaultBrowserDetectionAdapter,
): BrowserCapability[] {
	const projects = detectBrowserCapabilities(adapter);
	if (options?.requestedBrowserNames) {
		return selectRequestedProjects(projects, {
			includeBlocked: options.includeBlocked === true,
			requestedBrowserNames: options.requestedBrowserNames,
		});
	}

	return projects.filter((project) => {
		if (project.availability === BrowserAvailability.Available) {
			return true;
		}
		return (
			options?.includeBlocked === true &&
			project.availability === BrowserAvailability.Blocked
		);
	});
}

export function detectBrowserCapabilities(
	adapter = defaultBrowserDetectionAdapter,
): BrowserCapability[] {
	return [
		detectBrowserCapability(HarnessBrowserName.Chromium, adapter),
		detectBrowserCapability(HarnessBrowserName.Firefox, adapter),
		detectBrowserCapability(HarnessBrowserName.Webkit, adapter),
	];
}

function detectBrowserCapability(
	browserName: HarnessBrowserName,
	adapter: BrowserDetectionAdapter,
): BrowserCapability {
	const env = adapter.env ?? process.env;
	const overridePath = env[browserExecutableOverrideEnv[browserName]];
	if (overridePath) {
		return adapter.existsSync(overridePath)
			? {
					browserName,
					availability: BrowserAvailability.Available,
					executablePath: overridePath,
					detectionSource: DetectionSource.EnvironmentOverride,
				}
			: {
					browserName,
					availability: BrowserAvailability.Unavailable,
					reason: `${browserExecutableOverrideEnv[browserName]} points to a missing executable: ${overridePath}`,
				};
	}

	const systemPath = resolveSystemExecutablePath(browserName, adapter);
	if (systemPath) {
		return {
			browserName,
			availability: BrowserAvailability.Available,
			executablePath: systemPath,
			detectionSource: DetectionSource.SystemExecutable,
		};
	}

	const managedPath = adapter.resolveManagedExecutablePath(browserName);
	if (!managedPath || !adapter.existsSync(managedPath)) {
		return {
			browserName,
			availability: BrowserAvailability.Unavailable,
			reason: buildUnavailableReason(browserName),
		};
	}

	if (
		browserName === HarnessBrowserName.Webkit &&
		isNonDebianLinuxHost(adapter)
	) {
		return {
			browserName,
			availability: BrowserAvailability.Blocked,
			executablePath: managedPath,
			detectionSource: DetectionSource.PlaywrightManaged,
			reason:
				"WebKit is detected but blocked on non-Debian Linux hosts; run through `just setup-distrobox` if WebKit coverage is needed.",
		};
	}

	return {
		browserName,
		availability: BrowserAvailability.Available,
		executablePath: managedPath,
		detectionSource: DetectionSource.PlaywrightManaged,
	};
}

function selectRequestedProjects(
	projects: BrowserCapability[],
	options: {
		includeBlocked: boolean;
		requestedBrowserNames: string[];
	},
): BrowserCapability[] {
	const selectedProjects: BrowserCapability[] = [];
	const seenBrowserNames = new Set<string>();

	for (const rawBrowserName of options.requestedBrowserNames) {
		const browserName = parseHarnessBrowserName(rawBrowserName);
		if (seenBrowserNames.has(browserName)) {
			continue;
		}
		seenBrowserNames.add(browserName);

		const project = projects.find(
			(candidate) => candidate.browserName === browserName,
		);
		if (!project) {
			throw new Error(`Dashboard e2e browser ${browserName} was not detected.`);
		}

		if (project.availability === BrowserAvailability.Unavailable) {
			throw new Error(
				`Requested Dashboard e2e browser "${browserName}" is unavailable: ${project.reason ?? "no reason reported"}`,
			);
		}

		if (
			project.availability === BrowserAvailability.Blocked &&
			!options.includeBlocked
		) {
			throw new Error(
				[
					`Requested Dashboard e2e browser "${browserName}" is blocked: ${project.reason ?? "no reason reported"}`,
					"Set PLAYWRIGHT_INCLUDE_BLOCKED_PROJECTS=1 to opt into blocked browser projects explicitly.",
				].join(" "),
			);
		}

		selectedProjects.push(project);
	}

	return selectedProjects;
}

function parseHarnessBrowserName(value: string): HarnessBrowserName {
	for (const browserName of Object.values(HarnessBrowserName)) {
		if (value === browserName) {
			return browserName;
		}
	}
	throw new Error(
		`Unknown Dashboard e2e browser "${value}". Expected one of: ${Object.values(HarnessBrowserName).join(", ")}.`,
	);
}

function resolveSystemExecutablePath(
	browserName: HarnessBrowserName,
	adapter: BrowserDetectionAdapter,
): string | undefined {
	return systemBrowserCandidatePaths[browserName].find((candidate) =>
		adapter.existsSync(candidate),
	);
}

function resolveManagedExecutablePath(
	browserName: HarnessBrowserName,
): string | undefined {
	const playwrightModule = loadPlaywrightModule();
	if (!playwrightModule) {
		return undefined;
	}

	const browser =
		browserName === HarnessBrowserName.Firefox
			? playwrightModule.firefox
			: browserName === HarnessBrowserName.Webkit
				? playwrightModule.webkit
				: playwrightModule.chromium;
	return browser.executablePath();
}

function buildUnavailableReason(browserName: HarnessBrowserName): string {
	if (browserName === HarnessBrowserName.Webkit) {
		return "Playwright-managed WebKit executable was not detected. Run `just setup-playwright`; on non-Debian Linux, use `just setup-distrobox` for WebKit coverage.";
	}

	const candidatePaths = systemBrowserCandidatePaths[browserName].join(", ");
	return [
		`No system ${browserName} executable was detected at ${candidatePaths}.`,
		"Playwright-managed executable was also not detected.",
		"Run `just setup-playwright`, install the system browser named by that recipe, or set the matching AMAGI_PLAYWRIGHT_*_EXECUTABLE_PATH override.",
	].join(" ");
}

function loadPlaywrightModule():
	| {
			chromium: { executablePath(): string };
			firefox: { executablePath(): string };
			webkit: { executablePath(): string };
	  }
	| undefined {
	try {
		return require("playwright");
	} catch {
		return undefined;
	}
}

function isNonDebianLinuxHost(adapter: BrowserDetectionAdapter): boolean {
	if ((adapter.platform ?? process.platform) !== "linux") {
		return false;
	}
	if (adapter.distroboxEnterPath || adapter.containerId) {
		return false;
	}

	const osReleaseText = adapter.readOsRelease();
	const distroId = parseOsReleaseValue(osReleaseText, "ID");
	const distroLike = parseOsReleaseValue(osReleaseText, "ID_LIKE");
	return ![distroId, distroLike].some((value) =>
		value
			?.split(/\s+/u)
			.some((token) => token === "debian" || token === "ubuntu"),
	);
}

function readOsRelease(): string | undefined {
	try {
		return readFileSync("/etc/os-release", "utf8");
	} catch {
		return undefined;
	}
}

function parseOsReleaseValue(
	osReleaseText: string | undefined,
	key: string,
): string | undefined {
	for (const line of osReleaseText?.split("\n") ?? []) {
		const trimmed = line.trim();
		if (trimmed.startsWith(`${key}=`)) {
			return trimmed
				.slice(key.length + 1)
				.replace(/^"|"$/gu, "")
				.toLowerCase();
		}
	}
	return undefined;
}

const defaultBrowserDetectionAdapter: BrowserDetectionAdapter = {
	env: process.env,
	platform: process.platform,
	containerId: process.env.CONTAINER_ID,
	distroboxEnterPath: process.env.DISTROBOX_ENTER_PATH,
	existsSync,
	readOsRelease,
	resolveManagedExecutablePath,
};
