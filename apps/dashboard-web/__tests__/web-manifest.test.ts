import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

test("links the manifest and provides icons at the advertised sizes", () => {
	const manifest = JSON.parse(read("public/manifest.webmanifest"));
	for (const icon of manifest.icons) {
		const image = readFileSync(path.join(root, "public", icon.src));
		expect(`${image.readUInt32BE(16)}x${image.readUInt32BE(20)}`).toBe(
			icon.sizes,
		);
	}
	const html = read("index.html");
	expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
});
