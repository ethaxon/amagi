import { describe, expect, it, vi } from "vitest";
import { createCryptoServiceForStd, ensureCrypto } from "..";

const toHex = (bytes: Uint8Array) =>
	Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

describe("ensureCrypto and standard crypto adapter", () => {
	it("preserves secure-context native crypto unchanged", async () => {
		const originalSubtle = globalThis.crypto.subtle;
		const originalRandomUuid = globalThis.crypto.randomUUID;
		await ensureCrypto();
		expect(globalThis.crypto.subtle).toBe(originalSubtle);
		expect(globalThis.crypto.randomUUID).toBe(originalRandomUuid);
	});

	it("installs digest and randomUUID on non-secure crypto while preserving native getRandomValues", async () => {
		const getRandomValues = globalThis.crypto.getRandomValues.bind(
			globalThis.crypto,
		);
		const target: {
			crypto: {
				getRandomValues: Crypto["getRandomValues"];
				randomUUID?: Crypto["randomUUID"];
				subtle?: Pick<SubtleCrypto, "digest">;
			};
		} = { crypto: { getRandomValues } };

		await ensureCrypto({ capabilities: target });
		expect(target.crypto.getRandomValues).toBe(getRandomValues);
		expect(Object.keys(target.crypto.subtle ?? {})).toEqual(["digest"]);

		const message = new TextEncoder().encode(".abc.").subarray(1, 4);
		const service = createCryptoServiceForStd(target.crypto);
		expect(toHex(await service.sha256(message))).toBe(
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
		);
		expect(
			toHex(
				new Uint8Array(
					await (target.crypto.subtle?.digest("SHA-512", message) ??
						new ArrayBuffer(0)),
				),
			),
		).toBe(
			"ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
		);
		await expect(
			target.crypto.subtle?.digest("SHA-1", new Uint8Array()),
		).rejects.toThrow("Unsupported");
		expect(service.randomUuid()).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
		);
	});

	it("fails instead of inventing randomness when no native CSPRNG exists", async () => {
		await expect(ensureCrypto({ capabilities: {} })).rejects.toThrow(
			"native cryptographic random",
		);
	});

	it("hashes identically with native WebCrypto and falls back for HMAC when importKey/sign are absent", async () => {
		const message = new TextEncoder().encode(
			"The quick brown fox jumps over the lazy dog",
		);
		const key = new TextEncoder().encode("key");
		const digest = vi.fn(
			globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle),
		);
		const nativeAdapter = createCryptoServiceForStd({
			subtle: {
				digest,
				importKey: globalThis.crypto.subtle.importKey.bind(
					globalThis.crypto.subtle,
				),
				sign: globalThis.crypto.subtle.sign.bind(globalThis.crypto.subtle),
			},
			randomUUID: globalThis.crypto.randomUUID.bind(globalThis.crypto),
		});
		const fallbackHmacAdapter = createCryptoServiceForStd({});

		expect(
			toHex(await nativeAdapter.sha256(new TextEncoder().encode("abc"))),
		).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
		expect(digest).toHaveBeenCalledOnce();

		for (const adapter of [nativeAdapter, fallbackHmacAdapter]) {
			expect(toHex(await adapter.hmacSha256(key, message))).toBe(
				"f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
			);
		}
		await expect(fallbackHmacAdapter.sha256(new Uint8Array())).rejects.toThrow(
			"crypto.subtle.digest",
		);
		expect(() => fallbackHmacAdapter.randomUuid()).toThrow("crypto.randomUUID");
	});
});
