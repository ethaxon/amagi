import { describe, expect, it, vi } from "vitest";
import { createFetchHttpService } from "../../http";
import { defaultClientSettings } from "../../settings";
import { createDefaultAuthHttpInterceptor } from "../http-interceptor";

function createHttpHarness(options: {
	apiBaseUrl?: string;
	authorizationHeader?: string | null;
}) {
	const seenRequests: Array<{ url: string; headers: Headers }> = [];
	const httpService = createFetchHttpService({
		interceptors: [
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
		],
		fetchImpl: async (input, init) => {
			seenRequests.push({
				url: String(input),
				headers: new Headers(init?.headers),
			});
			return new Response("", { status: 200 });
		},
	});
	return { httpService, seenRequests };
}
describe("DefaultAuthHttpInterceptor", () => {
	it("injects authorization for relative protected URLs on the current api base", async () => {
		const { httpService, seenRequests } = createHttpHarness({
			apiBaseUrl: "http://127.0.0.1:7800/amagi/",
			authorizationHeader: "Bearer test-token",
		});

		await httpService.request({
			url: "/api/v1/libraries",
			apiBaseUrl: "http://127.0.0.1:7800/amagi",
			method: "GET",
		});

		expect(seenRequests).toHaveLength(1);
		expect(seenRequests[0]?.url).toBe(
			"http://127.0.0.1:7800/amagi/api/v1/libraries",
		);
		expect(seenRequests[0]?.headers.get("authorization")).toBe(
			"Bearer test-token",
		);
	});

	it("injects authorization for absolute protected URLs on the current api base", async () => {
		const { httpService, seenRequests } = createHttpHarness({
			authorizationHeader: "Bearer test-token",
		});

		await httpService.request({
			url: "http://127.0.0.1:7800/api/v1/sync/clients",
			method: "GET",
		});

		expect(seenRequests[0]?.headers.get("authorization")).toBe(
			"Bearer test-token",
		);
	});

	it("authorizes passkey management but not the sign-in endpoints beside it", async () => {
		const { httpService, seenRequests } = createHttpHarness({
			authorizationHeader: "Bearer test-token",
		});

		for (const url of [
			"/api/v1/auth/webauthn/credentials",
			"/api/v1/auth/totp/status",
			"/api/v1/auth/webauthn-other",
			"/api/v1/auth/start/default",
		]) {
			await httpService.request({
				url,
				apiBaseUrl: "http://127.0.0.1:7800",
				method: "GET",
			});
		}

		expect(
			seenRequests.map((request) => request.headers.get("authorization")),
		).toEqual(["Bearer test-token", "Bearer test-token", null, null]);
	});

	it("does not invalidate the OIDC session on 401 vault factor verification errors", async () => {
		const handleUnauthorizedResponse = vi.fn();
		const createService = (body: Record<string, unknown>) =>
			createFetchHttpService({
				interceptors: [
					createDefaultAuthHttpInterceptor({
						settingsService: {
							whenSettingsReady: async () =>
								defaultClientSettings("http://127.0.0.1:7800"),
						},
						authService: {
							whenUsableAuthorizationHeaderReady: async () =>
								"Bearer test-token",
							handleUnauthorizedResponse,
						},
					}),
				],
				fetchImpl: async () =>
					new Response(JSON.stringify(body), {
						status: 401,
						headers: { "content-type": "application/json" },
					}),
			});

		await createService({ code: "totp_verification_failed" }).request({
			url: "/api/v1/auth/totp/step-up",
			apiBaseUrl: "http://127.0.0.1:7800",
			method: "POST",
		});
		await createService({ code: "webauthn_verification_failed" }).request({
			url: "/api/v1/auth/webauthn/step-up/finish",
			apiBaseUrl: "http://127.0.0.1:7800",
			method: "POST",
		});
		expect(handleUnauthorizedResponse).not.toHaveBeenCalled();

		await createService({ code: "unauthenticated" }).request({
			url: "/api/v1/auth/totp/status",
			apiBaseUrl: "http://127.0.0.1:7800",
			method: "GET",
		});
		expect(handleUnauthorizedResponse).toHaveBeenCalledTimes(1);
	});

	it("does not inject authorization for public paths or other api bases", async () => {
		const { httpService, seenRequests } = createHttpHarness({
			authorizationHeader: "Bearer test-token",
		});

		await httpService.request({
			url: "api/v1/client/meta",
			apiBaseUrl: "http://127.0.0.1:7800",
			method: "GET",
		});
		await httpService.request({
			url: "http://127.0.0.1:7801/api/v1/libraries",
			method: "GET",
		});

		expect(seenRequests[0]?.headers.get("authorization")).toBeNull();
		expect(seenRequests[1]?.headers.get("authorization")).toBeNull();
	});

	it("does not overwrite an explicit authorization header", async () => {
		const { httpService, seenRequests } = createHttpHarness({
			authorizationHeader: "Bearer injected-token",
		});

		await httpService.request({
			url: "/api/v1/libraries",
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
