import {
	listRunningComposeServices,
	runDockerCompose,
	waitForPostgres,
} from "./e2e-db.ts";

let isStopping = false;

const alreadyRunning = await listRunningComposeServices();
const startedByScript =
	!alreadyRunning.includes("postgres") || !alreadyRunning.includes("dexidp");

await runDockerCompose(["up", "-d"]);
await waitForPostgres();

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
	// Preserve containers that were already running (e.g. an active `just dev` session).
	if (startedByScript) {
		await runDockerCompose(["stop"]);
	}
	process.exit(0);
}
