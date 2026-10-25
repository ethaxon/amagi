import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { repositoryRoot } from "../lib/repository.ts";

const cli = join(repositoryRoot, "scripts/dev-cli.ts");
const run = promisify(execFile);

test("shows help and can be imported without running the CLI", () => {
	const help = spawnSync(process.execPath, [cli], { encoding: "utf8" });
	assert.equal(help.status, 0, help.stderr);
	assert.match(help.stdout, /Amagi workspace/);

	const importOnly = spawnSync(
		process.execPath,
		[
			"--input-type=module",
			"-e",
			`import assert from "node:assert/strict";
			 process.argv.push("dev-cli.ts", "deps", "reset", "--no-interactive");
			 const argv = process.argv.slice();
			 await import(${JSON.stringify(pathToFileURL(cli).href)});
			 assert.deepEqual(process.argv, argv);
			 assert.equal(process.exitCode, undefined);`,
		],
		{ encoding: "utf8" },
	);
	assert.equal(importOnly.status, 0, importOnly.stderr);
	assert.equal(importOnly.stdout, "");
	assert.equal(importOnly.stderr, "");
});

test("requires explicit confirmation before resetting local data unattended", () => {
	const result = spawnSync(
		process.execPath,
		[cli, "deps", "reset", "--no-interactive"],
		{ encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 3_000 },
	);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /Supply --yes/);
});

test("a failing readiness probe sets a failing CLI exit status", async (t) => {
	const server = createServer((request, response) => {
		if (request.url === "/amagi/api/healthz") {
			response.end(
				JSON.stringify({ service: "amagi-api-server", status: "ok" }),
			);
		} else {
			response.writeHead(503).end();
		}
	});
	server.listen(0, "127.0.0.1");
	t.after(() => server.close());
	await once(server, "listening");
	const address = server.address();
	assert.ok(address && typeof address === "object");
	await assert.rejects(
		run(process.execPath, [
			cli,
			"api",
			"probe",
			"--url",
			`http://127.0.0.1:${address.port}/amagi`,
		]),
		{
			code: 1,
			stderr: "/api/readyz: HTTP 503\n",
			stdout: "/api/healthz: HTTP 200 ok\n",
		},
	);
});
