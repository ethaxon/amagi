import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { repositoryRoot } from "../../lib/repository.ts";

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

test("rejects unknown extension targets before dispatching a recipe", () => {
	const result = spawnSync(
		process.execPath,
		[cli, "build", "extension", "--browser", "webkit"],
		{ encoding: "utf8" },
	);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /webkit/);
});

test("probes both Amagi endpoints and prints the OpenAPI document", async (t) => {
	const openapi = { openapi: "3.1.0", paths: { "/api/client/meta": {} } };
	let ready = true;
	const server = createServer((request, response) => {
		response.setHeader("Content-Type", "application/json");
		if (request.url === "/amagi/docs/api.json") {
			response.end(JSON.stringify(openapi));
			return;
		}
		if (request.url === "/amagi/readyz" || request.url === "/amagi/healthz") {
			const ok = ready || request.url === "/amagi/healthz";
			response.statusCode = ok ? 200 : 503;
			response.end(
				JSON.stringify({
					service: "amagi-api-server",
					status: ok ? "ok" : "not_ready",
				}),
			);
			return;
		}
		response.writeHead(404).end();
	});
	const address = await new Promise<{ port: number }>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			assert.ok(address && typeof address === "object");
			resolve(address);
		});
	});
	t.after(() => {
		server.close();
	});
	const url = `http://127.0.0.1:${address.port}/amagi`;

	const probe = await run(process.execPath, [
		cli,
		"api",
		"probe",
		"--url",
		url,
	]);
	assert.match(probe.stdout, /\/healthz: HTTP 200 ok/);
	assert.match(probe.stdout, /\/readyz: HTTP 200 ok/);

	ready = false;
	await assert.rejects(
		run(process.execPath, [cli, "api", "probe", "--url", url]),
		{
			code: 1,
			stderr: "/readyz: HTTP 503\n",
			stdout: "/healthz: HTTP 200 ok\n",
		},
	);

	const spec = await run(process.execPath, [
		cli,
		"api",
		"openapi",
		"--url",
		url,
	]);
	assert.deepEqual(JSON.parse(spec.stdout), openapi);
});
