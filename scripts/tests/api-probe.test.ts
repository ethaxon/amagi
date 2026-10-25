import assert from "node:assert/strict";
import test from "node:test";
import { getOpenApi, probeApi } from "../lib/api.ts";

test("both probes validate Amagi status below the configured base path", async (t) => {
	const urls: string[] = [];
	t.mock.method(globalThis, "fetch", async (url: URL) => {
		urls.push(url.href);
		return Response.json({
			service: "amagi-api-server",
			status: url.pathname.endsWith("readyz") ? "not_ready" : "ok",
		});
	});
	assert.deepEqual(await probeApi("https://amagi.example/base"), [
		{ endpoint: "/api/healthz", ok: true, detail: "HTTP 200 ok" },
		{
			endpoint: "/api/readyz",
			ok: false,
			detail: "HTTP 200 unexpected Amagi status",
		},
	]);
	assert.deepEqual(urls, [
		"https://amagi.example/base/api/healthz",
		"https://amagi.example/base/api/readyz",
	]);
});

test("OpenAPI retrieval rejects a successful response without a paths map", async (t) => {
	const document = { openapi: "3.1.0", paths: {} };
	const fetch = t.mock.method(globalThis, "fetch", async (url: URL) => {
		assert.equal(url.href, "https://amagi.example/base/api/openapi.json");
		return Response.json(document);
	});
	assert.deepEqual(await getOpenApi("https://amagi.example/base"), document);
	fetch.mock.mockImplementation(() =>
		Promise.resolve(Response.json({ openapi: "3.1.0", paths: [] })),
	);
	await assert.rejects(
		getOpenApi("https://amagi.example/base"),
		/expected an OpenAPI document/,
	);
});
