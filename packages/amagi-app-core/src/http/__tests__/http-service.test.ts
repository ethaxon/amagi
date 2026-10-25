import { expect, it, vi } from "vitest";
import { createFetchHttpService, type HttpInterceptor } from "..";

it("passes the resolved request URL and normalized API base to interceptors", async () => {
	const intercept = vi.fn<HttpInterceptor["intercept"]>((_request, next) =>
		next(),
	);
	const httpService = createFetchHttpService({
		interceptors: [{ intercept }],
		fetchImpl: async () => new Response("", { status: 200 }),
	});
	await httpService.request({
		url: "/api/v1/libraries",
		apiBaseUrl: "http://127.0.0.1:7800",
		method: "GET",
	});
	expect(intercept.mock.calls[0]?.[0]).toMatchObject({
		resolvedUrl: new URL("http://127.0.0.1:7800/api/v1/libraries"),
		normalizedApiBase: new URL("http://127.0.0.1:7800/"),
	});
});
