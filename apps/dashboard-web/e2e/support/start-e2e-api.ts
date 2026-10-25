import { spawn } from "node:child_process";

import { repositoryRoot, resetE2eDatabase } from "./e2e-db.ts";

await resetE2eDatabase();

const child = spawn(
	"cargo",
	[
		"run",
		"--manifest-path",
		"apps/api-server/Cargo.toml",
		"--",
		"--config",
		"dev/amagi.config.e2e.toml",
	],
	{
		cwd: repositoryRoot,
		stdio: "inherit",
	},
);

let stopping = false;

function forwardSignal(signal: NodeJS.Signals) {
	if (stopping) {
		return;
	}
	stopping = true;
	child.kill(signal);
}

process.on("SIGINT", () => forwardSignal("SIGINT"));
process.on("SIGTERM", () => forwardSignal("SIGTERM"));

child.on("error", (error) => {
	console.error(error);
	process.exit(1);
});

child.on("exit", (code, signal) => {
	if (signal) {
		process.exit(0);
	}
	process.exit(code ?? 1);
});
