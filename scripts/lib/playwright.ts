import { existsSync, readFileSync } from "node:fs";
import process from "node:process";
import { runRecipe } from "./repository.ts";

export function setupPlaywright(): number {
	if (process.platform === "win32" || process.platform === "darwin")
		return runRecipe("setup-playwright-managed");

	if (process.platform !== "linux")
		throw new Error(`Playwright setup is unavailable on ${process.platform}.`);

	const release = existsSync("/etc/os-release")
		? readFileSync("/etc/os-release", "utf8")
		: "";
	const distro = release
		.split("\n")
		.filter((line) => /^ID(?:_LIKE)?=/.test(line))
		.join(" ");
	if (/\b(?:debian|ubuntu)\b/i.test(distro))
		return runRecipe("setup-playwright-managed");
	if (/\b(?:arch|manjaro|cachyos)\b/i.test(distro))
		return runRecipe("setup-playwright-arch");

	console.log(
		"Install Chromium and Firefox through your system package manager, or set AMAGI_PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH / AMAGI_PLAYWRIGHT_FIREFOX_EXECUTABLE_PATH before running Dashboard E2E.",
	);
	return 0;
}
