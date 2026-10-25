import fs from "node:fs";
import path from "node:path";
import { type } from "arktype";
import { readManifest } from "./manifest.ts";

const BrowserTarget = {
	Chrome: "chrome",
	Firefox: "firefox",
	Safari: "safari",
} as const;
type BrowserTarget = (typeof BrowserTarget)[keyof typeof BrowserTarget];

const targetOutputDirectories = {
	[BrowserTarget.Chrome]: "chrome-mv3",
	[BrowserTarget.Firefox]: "firefox-mv3",
	[BrowserTarget.Safari]: "safari-mv2",
} satisfies Record<BrowserTarget, string>;

const targetArgument = process.argv[2];
if (!targetArgument) {
	throw new Error("expected target argument: chrome, firefox, or safari");
}
const target = type.enumerated(...Object.values(BrowserTarget))(targetArgument);
if (target instanceof type.errors) {
	throw new Error(`unsupported target ${targetArgument}`);
}

const outputRoot = path.resolve(import.meta.dirname, "../.output");
if (!fs.existsSync(outputRoot)) {
	throw new Error(`WXT output directory does not exist: ${outputRoot}`);
}
const manifestPath = path.join(
	outputRoot,
	targetOutputDirectories[target],
	"manifest.json",
);

if (!fs.existsSync(manifestPath)) {
	throw new Error(
		`manifest.json not found for ${target} build at ${manifestPath}`,
	);
}

const manifest = readManifest(manifestPath);
const permissions = manifest.permissions ?? [];
const hostPermissions = manifest.host_permissions ?? [];
const action = manifest.action ?? manifest.browser_action ?? null;
const dataConsent =
	manifest.browser_specific_settings?.gecko?.data_collection_permissions;

if (target === BrowserTarget.Firefox) {
	if (
		!dataConsent?.required?.includes("bookmarksInfo") ||
		!dataConsent.required.includes("authenticationInfo") ||
		dataConsent.required.includes("none")
	) {
		throw new Error(
			`missing Firefox consent for authenticated bookmark sync in ${manifestPath}`,
		);
	}
} else if (dataConsent) {
	throw new Error(`unexpected Firefox consent declaration in ${manifestPath}`);
}

const apiPermissions = [
	"bookmarks",
	"storage",
	"tabs",
	"contextMenus",
	"alarms",
];
const localHosts = ["http://localhost/*", "http://127.0.0.1/*"];

// MV2 has no host permission keys; WXT folds them into the plain ones.
expectExactly("permissions", permissions, [
	...apiPermissions,
	// WXT adds it for the side panel entrypoint, which only Chrome has.
	...(target === BrowserTarget.Chrome ? ["sidePanel"] : []),
	...(manifest.manifest_version === 2 ? localHosts : []),
]);

if (manifest.manifest_version === 3) {
	expectExactly("host_permissions", hostPermissions, localHosts);
	expectExactly(
		"optional_host_permissions",
		manifest.optional_host_permissions ?? [],
		["https://*/*"],
	);
}

for (const key of [
	"permissions",
	"host_permissions",
	"optional_permissions",
	"optional_host_permissions",
] as const) {
	if (manifest[key]?.includes("<all_urls>")) {
		throw new Error(`unexpected <all_urls> in ${key} of ${manifestPath}`);
	}
}

if (!action?.default_popup) {
	throw new Error(`missing action.default_popup in ${manifestPath}`);
}

console.log(`manifest smoke check passed for ${target}: ${manifestPath}`);

function expectExactly(
	key: string,
	actual: readonly string[],
	expected: readonly string[],
) {
	if (
		JSON.stringify([...actual].sort()) !== JSON.stringify([...expected].sort())
	) {
		throw new Error(
			`expected ${key} to be ${expected.join(", ")} in ${manifestPath}, found ${actual.join(", ")}`,
		);
	}
}
