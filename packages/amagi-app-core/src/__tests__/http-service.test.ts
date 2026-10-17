import { describe, expect, it } from "vitest";
import {
	createDefaultAuthHttpInterceptor,
	createFetchHttpService,
	type HttpInterceptor,
	type HttpResolvedRequest,
} from "../infra/http";
import { defaultClientSettings } from "../infra/settings";

function createHttpHarness(options: {
	fetchImpl: typeof fetch;
	apiBaseUrl?: string;
	authorizationHeader?: string | null;
	includeDefaultAuthInterceptor?: boolean;
	includeCaptureInterceptor?: boolean;
}) {
	const seenRequests: Array<{ url: string; headers: Headers }> = [];
	let capturedRequest: HttpResolvedRequest | null = null;
	const interceptors: HttpInterceptor[] = [];
	if (options.includeCaptureInterceptor)
		interceptors.push({
			intercept(request, next) {
				capturedRequest = request;
				return next();
			},
		});
	if (options.includeDefaultAuthInterceptor)
		interceptors.push(
			createDefaultAuthHttpInterceptor({
				settingsService: {
					whenSettingsReady: async () =>
						defaultClientSettings(
							options.apiBaseUrl ?? "http://127.0.0.1:7800",
						),
				},
				authService: {
					whenUsableAuthorizationHeaderReady: async () =>
						options.authorizationHeader ?? null,
				},
			}),
		);
	const httpService = createFetchHttpService({
		interceptors,
		fetchImpl: async (input, init) => {
			seenRequests.push({
				url: input instanceof URL ? input.toString() : String(input),
				headers: new Headers(init?.headers),
			});
			return options.fetchImpl(input, init);
		},
	});

	return {
		httpService,
		seenRequests,
		getCapturedRequest: () => capturedRequest,
	};
}

describe("HttpService", () => {
	it("passes resolvedUrl and normalizedApiBase to interceptors after a single URL resolution", async () => {
		const { httpService, getCapturedRequest } = createHttpHarness({
			fetchImpl: async () => new Response("", { status: 200 }),
			includeCaptureInterceptor: true,
		});

		await httpService.request({
			url: "/api/v1/dashboard/libraries",
			apiBaseUrl: "http://127.0.0.1:7800",
			method: "GET",
		});

		expect(getCapturedRequest()).toMatchObject({
			resolvedUrl: new URL("http://127.0.0.1:7800/api/v1/dashboard/libraries"),
			normalizedApiBase: new URL("http://127.0.0.1:7800/"),
		});
	});

	it("injects authorization for relative protected URLs on the current api base", async () => {
		const { httpService, seenRequests } = createHttpHarness({
			fetchImpl: async () => new Response("", { status: 200 }),
			authorizationHeader: "Bearer test-token",
			includeDefaultAuthInterceptor: true,
		});

		await httpService.request({
			url: "/api/v1/dashboard/libraries",
			apiBaseUrl: "http://127.0.0.1:7800",
			method: "GET",
		});

		expect(seenRequests).toHaveLength(1);
		expect(seenRequests[0]?.url).toBe(
			"http://127.0.0.1:7800/api/v1/dashboard/libraries",
		);
		expect(seenRequests[0]?.headers.get("authorization")).toBe(
			"Bearer test-token",
		);
	});

	it("injects authorization for absolute protected URLs on the current api base", async () => {
		const { httpService, seenRequests } = createHttpHarness({
			fetchImpl: async () => new Response("", { status: 200 }),
			authorizationHeader: "Bearer test-token",
			includeDefaultAuthInterceptor: true,
		});

		await httpService.request({
			url: "http://127.0.0.1:7800/api/v1/sync/clients",
			method: "GET",
		});

		expect(seenRequests[0]?.headers.get("authorization")).toBe(
			"Bearer test-token",
		);
	});

	it("does not inject authorization for public paths or other api bases", async () => {
		const { httpService, seenRequests } = createHttpHarness({
			fetchImpl: async () => new Response("", { status: 200 }),
			authorizationHeader: "Bearer test-token",
			includeDefaultAuthInterceptor: true,
		});

		await httpService.request({
			url: "api/client/meta",
			apiBaseUrl: "http://127.0.0.1:7800",
			method: "GET",
		});
		await httpService.request({
			url: "http://127.0.0.1:7801/api/v1/dashboard/libraries",
			method: "GET",
		});

		expect(seenRequests[0]?.headers.get("authorization")).toBeNull();
		expect(seenRequests[1]?.headers.get("authorization")).toBeNull();
	});

	it("does not overwrite an explicit authorization header", async () => {
		const { httpService, seenRequests } = createHttpHarness({
			fetchImpl: async () => new Response("", { status: 200 }),
			authorizationHeader: "Bearer injected-token",
			includeDefaultAuthInterceptor: true,
		});

		await httpService.request({
			url: "/api/v1/dashboard/libraries",
			apiBaseUrl: "http://127.0.0.1:7800",
			method: "GET",
			headers: {
				authorization: "Bearer explicit-token",
			},
		});

		expect(seenRequests[0]?.headers.get("authorization")).toBe(
			"Bearer explicit-token",
		);
	});
});
