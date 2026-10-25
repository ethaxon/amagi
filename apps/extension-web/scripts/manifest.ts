import { readFileSync } from "node:fs";
import { type } from "arktype";

const Action = type({ "default_popup?": "string" });
const Manifest = type({
	manifest_version: "2 | 3",
	"action?": Action,
	"browser_action?": Action,
	"browser_specific_settings?": {
		"gecko?": {
			"data_collection_permissions?": { "required?": "string[]" },
		},
	},
	"permissions?": "string[]",
	"host_permissions?": "string[]",
	"optional_permissions?": "string[]",
	"optional_host_permissions?": "string[]",
});

export function readManifest(manifestPath: string) {
	const raw: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
	const manifest = Manifest(raw);
	if (manifest instanceof type.errors) {
		throw new Error(`Invalid manifest at ${manifestPath}: ${manifest.summary}`);
	}
	return manifest;
}
