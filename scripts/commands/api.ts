import process from "node:process";
import { message, object, option, string, withDefault } from "@optique/core";
import { defineCommand } from "@optique/discover/command";
import { getOpenApi, probeApi } from "../lib/api.ts";

const urlOption = withDefault(
	option("--url", string({ metavar: "URL" }), {
		description: message`Amagi API base URL. Default is http://localhost:7800.`,
	}),
	"http://localhost:7800",
);

export const apiCommands = [
	defineCommand({
		path: ["api", "probe"],
		parser: object({ url: urlOption }),
		metadata: { brief: message`Check API liveness and database readiness.` },
		async handler({ url }) {
			const results = await probeApi(url);
			for (const { endpoint, detail, ok } of results) {
				const line = `${endpoint}: ${detail}`;
				if (ok) console.log(line);
				else console.error(line);
			}
			if (results.some(({ ok }) => !ok)) process.exitCode = 1;
		},
	}),
	defineCommand({
		path: ["api", "openapi"],
		parser: object({ url: urlOption }),
		metadata: {
			brief: message`Print the running API's OpenAPI document as JSON.`,
		},
		async handler({ url }) {
			const document = await getOpenApi(url);
			console.log(JSON.stringify(document, null, 2));
		},
	}),
];
