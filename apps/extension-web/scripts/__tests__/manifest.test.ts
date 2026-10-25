import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { readManifest } from "../manifest.ts";

test("rejects an inherited property name as a browser target", () => {
	const result = spawnSync(
		process.execPath,
		[join(import.meta.dirname, "../manifest-smoke.ts"), "constructor"],
		{ encoding: "utf8" },
	);
	expect(result.status).toBe(1);
	expect(result.stderr).toContain("unsupported target constructor");
});

test("rejects a manifest with malformed permissions", ({ onTestFinished }) => {
	const directory = mkdtempSync(join(tmpdir(), "amagi-manifest-test-"));
	onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
	const manifestPath = join(directory, "manifest.json");
	writeFileSync(
		manifestPath,
		JSON.stringify({ manifest_version: 3, permissions: "bookmarks" }),
	);
	expect(() => readManifest(manifestPath)).toThrow(
		/Invalid manifest.*permissions/,
	);
});
