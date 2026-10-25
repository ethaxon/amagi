import { execFile, spawn } from "node:child_process";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { e2eDatabaseName } from "./constants.ts";

const execFileAsync = promisify(execFile);

export const repositoryRoot = path.resolve(import.meta.dirname, "../../../..");

function composeArgs(args: readonly string[]) {
	return [
		"compose",
		"--project-directory",
		".",
		"-f",
		"dev/deps.compose.yaml",
		...args,
	];
}

export function runDockerCompose(args: readonly string[]): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		const child = spawn("docker", composeArgs(args), {
			cwd: repositoryRoot,
			stdio: "inherit",
		});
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

export async function listRunningComposeServices() {
	try {
		const { stdout } = await execFileAsync(
			"docker",
			composeArgs(["ps", "--status", "running", "--services"]),
			{ cwd: repositoryRoot },
		);
		return stdout
			.split(/\r?\n/u)
			.map((line) => line.trim())
			.filter(Boolean);
	} catch {
		return [];
	}
}

export async function waitForPostgres(timeoutMs = 60_000) {
	const deadline = Temporal.Now.instant().add({ milliseconds: timeoutMs });
	let lastError: unknown = null;
	while (Temporal.Instant.compare(Temporal.Now.instant(), deadline) < 0) {
		try {
			await execFileAsync(
				"docker",
				composeArgs([
					"exec",
					"-T",
					"postgres",
					"pg_isready",
					"-U",
					"amagi",
					"-d",
					"postgres",
				]),
				{ cwd: repositoryRoot },
			);
			return;
		} catch (error) {
			lastError = error;
			await delay(500);
		}
	}
	throw new Error(
		`Postgres did not become ready within ${timeoutMs}ms: ${String(lastError)}`,
	);
}

async function execPsql(database: string, sql: string) {
	await execFileAsync(
		"docker",
		composeArgs([
			"exec",
			"-T",
			"postgres",
			"psql",
			"-v",
			"ON_ERROR_STOP=1",
			"-U",
			"amagi",
			"-d",
			database,
			"-c",
			sql,
		]),
		{ cwd: repositoryRoot },
	);
}

/**
 * Recreates the isolated E2E database before the E2E API server boots so each
 * run starts clean and never touches the `amagi` database used by `just dev`.
 */
export async function resetE2eDatabase() {
	await waitForPostgres();
	await runDockerCompose([
		"exec",
		"-T",
		"postgres",
		"dropdb",
		"-U",
		"amagi",
		"--if-exists",
		"--force",
		"--",
		e2eDatabaseName,
	]);
	await runDockerCompose([
		"exec",
		"-T",
		"postgres",
		"createdb",
		"-U",
		"amagi",
		"--",
		e2eDatabaseName,
	]);
}

/**
 * Truncates all application tables in the isolated E2E database after a test
 * run so no user rows linger between runs.
 */
export async function cleanupE2eDatabase() {
	await waitForPostgres(15_000);
	await execPsql(
		e2eDatabaseName,
		`
		DO $cleanup$
		DECLARE r record;
		BEGIN
			FOR r IN SELECT schemaname, tablename FROM pg_tables
				WHERE schemaname = 'public' AND tablename <> 'seaql_migrations'
			LOOP
				EXECUTE format('TRUNCATE TABLE %I.%I RESTART IDENTITY CASCADE', r.schemaname, r.tablename);
			END LOOP;
		END $cleanup$;
	`,
	);
}
