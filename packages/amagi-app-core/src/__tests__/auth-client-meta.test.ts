import { describe, expect, it } from "vitest";

import {
	AuthSourceSessionStatus,
	CLIENT_SETTINGS_V1_VERSION,
	ClientLogLevel,
	ClientOidcSourceType,
	ConnectionStatus,
	defaultClientSettings,
} from "../infra/auth";
import {
	ClientMetaFetchError,
	fetchClientMeta,
} from "../infra/auth/client-meta";

describe("client-meta enums", () => {
	it("declares stable enum members for source types", () => {
		expect(ClientOidcSourceType.OidcTokenSet).toBe("oidc-token-set");
	});

	it("declares stable enum members for session/connection status", () => {
		expect(AuthSourceSessionStatus.Authenticated).toBe("authenticated");
		expect(ConnectionStatus.Reachable).toBe("reachable");
		expect(ClientLogLevel.Info).toBe("info");
	});

	it("produces sane default settings", () => {
		const settings = defaultClientSettings("http://localhost:4173");
		expect(settings.apiBaseUrl).toBe("http://localhost:4173");
		expect(settings.enabledAuthSources).toEqual([]);
		expect(settings.selectedAuthSource).toBeNull();
		expect(settings.logLevel).toBe(ClientLogLevel.Info);
		expect(CLIENT_SETTINGS_V1_VERSION).toBe(1);
	});
});

describe("fetchClientMeta", () => {
	it("resolves the public meta payload", async () => {
		const fetchImpl = async () =>
			new Response(
				JSON.stringify({
					service: "amagi-api-server",
					defaultOidcSource: "primary",
					oidcSources: [
						{
							source: "primary",
							displayName: "primary",
							type: ClientOidcSourceType.OidcTokenSet,
							loginPath: "/api/auth/token-set/oidc/source/primary/start",
							configProjectionPath:
								"/api/auth/token-set/oidc/source/primary/config",
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);

		const meta = await fetchClientMeta({
			baseUrl: "http://localhost:4173",
			fetchImpl,
		});
		expect(meta.service).toBe("amagi-api-server");
		expect(meta.defaultOidcSource).toBe("primary");
		expect(meta.oidcSources).toHaveLength(1);
		expect(meta.oidcSources[0]?.source).toBe("primary");
	});

	it("never sends an Authorization header", async () => {
		const seen: Record<string, string> = {};
		const fetchImpl = async (_url: RequestInfo | URL, init?: RequestInit) => {
			for (const [key, value] of new Headers(init?.headers).entries()) {
				seen[key.toLowerCase()] = value;
			}
			return new Response(
				JSON.stringify({
					service: "amagi-api-server",
					defaultOidcSource: null,
					oidcSources: [],
				}),
				{ status: 200 },
			);
		};

		await fetchClientMeta({ baseUrl: "http://localhost:4173", fetchImpl });
		expect(seen.authorization).toBeUndefined();
	});

	it("throws on non-2xx status", async () => {
		const fetchImpl = async () => new Response("", { status: 500 });
		await expect(
			fetchClientMeta({ baseUrl: "http://localhost:4173", fetchImpl }),
		).rejects.toBeInstanceOf(ClientMetaFetchError);
	});

	it("throws on malformed payload", async () => {
		const fetchImpl = async () =>
			new Response(JSON.stringify({ service: "x" }), { status: 200 });
		await expect(
			fetchClientMeta({ baseUrl: "http://localhost:4173", fetchImpl }),
		).rejects.toBeInstanceOf(ClientMetaFetchError);
	});

	it("wraps network errors", async () => {
		const fetchImpl = async () => {
			throw new TypeError("Failed to fetch");
		};
		await expect(
			fetchClientMeta({ baseUrl: "http://localhost:4173", fetchImpl }),
		).rejects.toBeInstanceOf(ClientMetaFetchError);
	});
});
