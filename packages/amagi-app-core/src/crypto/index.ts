export {
	type CryptoCapabilities,
	type EnsureCryptoOptions,
	ensureCrypto,
} from "./polyfill";

export interface CryptoService {
	sha256(message: Uint8Array): Promise<Uint8Array>;
	hmacSha256(key: Uint8Array, message: Uint8Array): Promise<Uint8Array>;
	randomUuid(): string;
}

type StdCrypto = Partial<Pick<Crypto, "randomUUID" | "getRandomValues">> & {
	readonly subtle?: Partial<
		Pick<SubtleCrypto, "digest" | "importKey" | "sign">
	>;
};

function isUnsupportedAlgorithm(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"name" in error &&
		error.name === "NotSupportedError"
	);
}

/**
 * Wraps the realm's standard `Crypto` object. `sha256` and `randomUuid` rely on
 * Web Crypto primitives guaranteed at startup by `ensureCrypto()` /
 * `ensurePolyfills()`, while `hmacSha256` falls back lazily to `@noble/hashes`
 * when `subtle.importKey`/`subtle.sign` are absent on non-secure origins.
 */
export function createCryptoServiceForStd(
	crypto: StdCrypto | null = globalThis.crypto,
): CryptoService {
	const subtle = crypto?.subtle;
	return {
		async sha256(message) {
			if (typeof subtle?.digest !== "function") {
				throw new Error(
					"SHA-256 requires crypto.subtle.digest; run ensurePolyfills() before using CryptoService",
				);
			}
			const bytes = Uint8Array.from(message);
			return new Uint8Array(await subtle.digest("SHA-256", bytes));
		},
		async hmacSha256(key, message) {
			const rawKey = Uint8Array.from(key);
			const bytes = Uint8Array.from(message);
			if (
				typeof subtle?.importKey === "function" &&
				typeof subtle.sign === "function"
			) {
				try {
					const imported = await subtle.importKey(
						"raw",
						rawKey,
						{ name: "HMAC", hash: "SHA-256" },
						false,
						["sign"],
					);
					return new Uint8Array(await subtle.sign("HMAC", imported, bytes));
				} catch (error) {
					if (!isUnsupportedAlgorithm(error)) throw error;
				}
			}
			const [{ hmac }, { sha256 }] = await Promise.all([
				import("@noble/hashes/hmac"),
				import("@noble/hashes/sha2"),
			]);
			return hmac(sha256, rawKey, bytes);
		},
		randomUuid() {
			if (typeof crypto?.randomUUID !== "function") {
				throw new Error(
					"Creating a client ID requires crypto.randomUUID; run ensurePolyfills() before using CryptoService",
				);
			}
			return crypto.randomUUID();
		},
	};
}
