import { spawn } from "node:child_process";
import path from "node:path";

const repositoryRoot = path.resolve(import.meta.dirname, "../../../..");
let isStopping = false;

await runDockerCompose(["up", "-d"]);

process.on("SIGINT", () => {
	void stopDevDeps();
});
process.on("SIGTERM", () => {
	void stopDevDeps();
});

setInterval(() => {}, 60_000);

async function stopDevDeps() {
	if (isStopping) {
		return;
	}
	isStopping = true;
	await runDockerCompose(["down"]);
	process.exit(0);
}

function runDockerCompose(args) {
	return new Promise((resolve, reject) => {
		const child = spawn(
			"docker",
			["compose", "-f", "devdeps.compose.yaml", ...args],
			{
				cwd: repositoryRoot,
				stdio: "inherit",
			},
		);
		child.on("error", reject);
		child.on("exit", (code) => {
			if (code === 0) {
				resolve();
				return;
			}
			reject(new Error(`docker compose ${args.join(" ")} exited with ${code}`));
		});
	});
}
