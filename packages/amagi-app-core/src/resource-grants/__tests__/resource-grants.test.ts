import { describe, expect, it, vi } from "vitest";
import type { AppCoreNativeResourceGrant } from "../../api-client";
import { createCryptoServiceForStd } from "../../crypto";
import {
	ASSET_ID,
	createFixtureResourceGrant,
	TEST_RESOURCE_USER_ID,
} from "../../testing/resource-grant.fixture";
import { decodeBase64Url, ResourceGrantServiceForWeb } from "..";

describe("ResourceGrantService", () => {
	it("coalesces primary grant issuance and attenuates valid Macaroon V2JSON child caveats", async () => {
		const issuedAtSeconds = 1_800_000_000;
		const issue = vi.fn(async () =>
			createFixtureResourceGrant({ issuedAtSeconds }),
		);
		using service = new ResourceGrantServiceForWeb({
			apiBaseUrl: "https://api.example.test",
			issue,
			crypto: createCryptoServiceForStd({}),
			now: () => issuedAtSeconds * 1000,
			isVisible: () => true,
			onVisibilityChange: () => () => {},
		});

		const [first, second] = await Promise.all([
			service.deriveAssetUrl(ASSET_ID),
			service.deriveAssetUrl(ASSET_ID),
		]);
		expect(issue).toHaveBeenCalledTimes(1);
		expect(first.url).toBe(second.url);

		const parsedUrl = new URL(first.url);
		expect(parsedUrl.origin).toBe("https://api.example.test");
		expect(parsedUrl.pathname).toBe(`/api/v1/assets/${ASSET_ID}`);
		const token = parsedUrl.searchParams.get("resource_token");
		expect(token).toBeTruthy();

		const macaroon = JSON.parse(
			new TextDecoder().decode(decodeBase64Url(token ?? "")),
		) as { v: number; c: Array<{ i64: string }>; s64: string };
		expect(macaroon.v).toBe(2);
		expect(macaroon.c).toHaveLength(2);
		const caveat0 = new TextDecoder().decode(
			decodeBase64Url(macaroon.c[0]?.i64 ?? ""),
		);
		const caveat1 = new TextDecoder().decode(
			decodeBase64Url(macaroon.c[1]?.i64 ?? ""),
		);
		expect(caveat0).toBe(
			`resource = {"userId":"${TEST_RESOURCE_USER_ID}","path":"assets/${ASSET_ID}"}`,
		);
		expect(caveat1).toBe(
			`window = {"issuedAt":${issuedAtSeconds},"expiresAt":${issuedAtSeconds + 300}}`,
		);
		expect(decodeBase64Url(macaroon.s64)).toHaveLength(32);
	});

	it("rejects invalid asset IDs and refuses requests after disposal", async () => {
		const issuedAtSeconds = 1_800_000_000;
		const grant = createFixtureResourceGrant({ issuedAtSeconds });
		using service = new ResourceGrantServiceForWeb({
			apiBaseUrl: "https://api.example.test",
			issue: async () => grant,
			crypto: createCryptoServiceForStd({}),
			now: () => issuedAtSeconds * 1000,
			isVisible: () => true,
			onVisibilityChange: () => () => {},
		});
		await expect(service.deriveAssetUrl("../secret")).rejects.toThrow(
			"Invalid canonical asset identifier",
		);
		await expect(service.deriveAssetUrl("not-a-uuid")).rejects.toThrow(
			"Invalid canonical asset identifier",
		);
		service[Symbol.dispose]();
		await expect(service.deriveAssetUrl(ASSET_ID)).rejects.toThrow();
	});

	it.each([
		["WebCrypto", createCryptoServiceForStd(globalThis.crypto)],
		["fallback", createCryptoServiceForStd({})],
	] as const)("derives the Rust-compatible asset signature with %s", async (_, crypto) => {
		const issuedAtSeconds = 1_800_000_000;
		const rustGrant: AppCoreNativeResourceGrant = {
			grant: JSON.stringify({
				v: 2,
				i64: "eyJ2IjoxLCJraWQiOiI0YmIwNmY4ZTRlM2E3NzE1ZDIwMWQ1NzNkMGFhNDIzNyIsImF1ZGllbmNlIjoidXJuOmFtYWdpOm5hdGl2ZS1yZXNvdXJjZXMiLCJ1c2VySWQiOiIwMTk2MTIzNC01Njc4LTdhYmMtOGRlZi0wMTIzNDU2Nzg5YWIiLCJzY29wZSI6Im5hdGl2ZS1yZXNvdXJjZTpyZWFkIiwiaXNzdWVkQXQiOjE4MDAwMDAwMDAsImV4cGlyZXNBdCI6MTgwMDAwMzYwMCwiY2hpbGRUdGxTZWNvbmRzIjozMDB9",
				c: [],
				s64: "MEAZ9rcaIKzc7A_2veWa3Hc3yhU4pKB6l0Kn6Z1_zXo",
			}),
			issuedAt: "2027-01-15T08:00:00Z",
			expiresAt: "2027-01-15T09:00:00Z",
			childTtlSeconds: 300,
		};
		using service = new ResourceGrantServiceForWeb({
			apiBaseUrl: "https://api.example.test",
			issue: async () => rustGrant,
			crypto,
			now: () => issuedAtSeconds * 1000,
			isVisible: () => true,
			onVisibilityChange: () => () => {},
		});
		const derived = await service.deriveAssetUrl(ASSET_ID);
		const token = new URL(derived.url).searchParams.get("resource_token") ?? "";
		const child = JSON.parse(
			new TextDecoder().decode(decodeBase64Url(token)),
		) as { s64: string };
		expect(child.s64).toBe("KA895EATU3GVcEh2koz74WQ4x0M_Mv49fALU8m3E90E");
	});

	it("caches derived asset URLs across second boundaries and invalidates on renewal", async () => {
		let nowMs = 1_800_000_000_000;
		let issueCount = 0;
		const issue = vi.fn(async () => {
			issueCount += 1;
			return createFixtureResourceGrant({
				issuedAtSeconds: Math.floor(nowMs / 1000) + issueCount - 1,
			});
		});
		const baseCrypto = createCryptoServiceForStd(globalThis.crypto);
		const hmac = vi.fn((key: Uint8Array, message: Uint8Array) =>
			baseCrypto.hmacSha256(key, message),
		);
		using service = new ResourceGrantServiceForWeb({
			apiBaseUrl: "https://api.example.test",
			issue,
			crypto: { hmacSha256: hmac },
			now: () => nowMs,
			isVisible: () => true,
			onVisibilityChange: () => () => {},
		});

		const first = await service.deriveAssetUrl(ASSET_ID);
		expect(hmac).toHaveBeenCalledTimes(2);

		// Advancing 5 seconds across a second boundary still reuses the cached URL
		// without calling WebCrypto HMAC again.
		nowMs += 5_000;
		const second = await service.deriveAssetUrl(ASSET_ID);
		expect(second).toEqual(first);
		expect(hmac).toHaveBeenCalledTimes(2);
		expect(issue).toHaveBeenCalledTimes(1);

		// Forced renewal replaces the primary grant and re-derives a fresh URL.
		nowMs += 5_000;
		const renewed = await service.deriveAssetUrl(ASSET_ID, { renew: true });
		expect(renewed.url).not.toBe(first.url);
		expect(issue).toHaveBeenCalledTimes(2);
		expect(hmac).toHaveBeenCalledTimes(4);
	});

	it("isolates shared grant issuance from an individual caller's AbortSignal", async () => {
		const issuedAtSeconds = 1_800_000_000;
		let resolveIssue!: (grant: AppCoreNativeResourceGrant) => void;
		let capturedSignal: AbortSignal | undefined;
		const issue = vi.fn(
			(signal: AbortSignal) =>
				new Promise<AppCoreNativeResourceGrant>((resolve) => {
					capturedSignal = signal;
					resolveIssue = resolve;
				}),
		);
		using service = new ResourceGrantServiceForWeb({
			apiBaseUrl: "https://api.example.test",
			issue,
			crypto: createCryptoServiceForStd({}),
			now: () => issuedAtSeconds * 1000,
			isVisible: () => true,
			onVisibilityChange: () => () => {},
		});

		using lease1 = service.activate();
		using _lease2 = service.activate();
		const caller1 = new AbortController();
		const caller2 = new AbortController();

		const pending1 = service.deriveAssetUrl(ASSET_ID, {
			signal: caller1.signal,
		});
		const pending2 = service.deriveAssetUrl(ASSET_ID, {
			signal: caller2.signal,
		});

		// Row 1 unmounts while the primary grant request is still in flight.
		caller1.abort(new DOMException("Row 1 unmounted", "AbortError"));
		lease1[Symbol.dispose]();
		await expect(pending1).rejects.toThrow("Row 1 unmounted");
		expect(capturedSignal?.aborted).toBe(false);

		resolveIssue(createFixtureResourceGrant({ issuedAtSeconds }));
		const derived = await pending2;
		expect(derived.url).toContain(`/api/v1/assets/${ASSET_ID}?resource_token=`);
		expect(issue).toHaveBeenCalledTimes(1);
	});
});
