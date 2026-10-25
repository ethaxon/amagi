export interface CryptoCapabilities {
	readonly crypto?: {
		readonly getRandomValues?: Crypto["getRandomValues"];
		readonly randomUUID?: Crypto["randomUUID"];
		readonly subtle?: {
			readonly digest?: SubtleCrypto["digest"];
		};
	};
}

export interface EnsureCryptoOptions {
	capabilities?: CryptoCapabilities;
}

let pendingGlobalCrypto: Promise<void> | undefined;

async function installMissingCryptoApis(
	capabilities: CryptoCapabilities,
): Promise<void> {
	const crypto = capabilities.crypto;
	if (typeof crypto?.getRandomValues !== "function") {
		throw new Error(
			"Authentication requires a native cryptographic random source",
		);
	}
	const getRandomValues = crypto.getRandomValues;
	const missing: Promise<void>[] = [];

	if (typeof crypto.subtle?.digest !== "function") {
		missing.push(
			import("@noble/hashes/sha2").then(({ sha256, sha384, sha512 }) => {
				if (typeof crypto.subtle?.digest === "function") {
					return;
				}
				const digest = async (
					algorithm: AlgorithmIdentifier,
					data: BufferSource,
				): Promise<ArrayBuffer> => {
					const name =
						typeof algorithm === "string" ? algorithm : algorithm.name;
					const hash = {
						"SHA-256": sha256,
						"SHA-384": sha384,
						"SHA-512": sha512,
					}[name.toUpperCase()];
					if (!hash) {
						throw new DOMException(
							"Unsupported digest algorithm",
							"NotSupportedError",
						);
					}
					const bytes = ArrayBuffer.isView(data)
						? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
						: new Uint8Array(data);
					return Uint8Array.from(hash(bytes)).buffer;
				};
				// Deliberately installs only the digest capability required by
				// SecurityDept and Amagi on non-secure origins; it does not claim a
				// complete SubtleCrypto implementation.
				if (crypto.subtle) {
					Object.defineProperty(crypto.subtle, "digest", {
						configurable: true,
						value: digest,
					});
				} else {
					Object.defineProperty(crypto, "subtle", {
						configurable: true,
						value: { digest },
					});
				}
			}),
		);
	}

	if (typeof crypto.randomUUID !== "function") {
		missing.push(
			import("uuid").then(({ v4 }) => {
				if (typeof crypto.randomUUID === "function") {
					return;
				}
				const randomUUID =
					(): `${string}-${string}-${string}-${string}-${string}` => {
						const bytes = new Uint8Array(16);
						getRandomValues.call(crypto, bytes);
						return v4({
							random: bytes,
						}) as `${string}-${string}-${string}-${string}-${string}`;
					};
				Object.defineProperty(crypto, "randomUUID", {
					configurable: true,
					value: randomUUID,
				});
			}),
		);
	}

	if (missing.length > 0) {
		await Promise.all(missing);
	}
}

/**
 * Ensures Web Crypto APIs needed by SecurityDept and Amagi on non-secure
 * origins (`crypto.subtle.digest` for SHA-256/384/512 and `crypto.randomUUID`),
 * preserving native implementations and requiring a native CSPRNG.
 */
export async function ensureCrypto(
	options?: EnsureCryptoOptions,
): Promise<void> {
	const capabilities = options?.capabilities ?? globalThis;
	const crypto = capabilities.crypto;
	if (typeof crypto?.getRandomValues !== "function") {
		throw new Error(
			"Authentication requires a native cryptographic random source",
		);
	}
	if (
		typeof crypto.subtle?.digest === "function" &&
		typeof crypto.randomUUID === "function"
	) {
		return;
	}
	if (capabilities === globalThis) {
		pendingGlobalCrypto ??= installMissingCryptoApis(capabilities).finally(
			() => {
				pendingGlobalCrypto = undefined;
			},
		);
		await pendingGlobalCrypto;
		return;
	}
	await installMissingCryptoApis(capabilities);
}
