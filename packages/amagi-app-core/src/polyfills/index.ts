import { ensureCrypto } from "../crypto/polyfill";
import { ensureResourceManagement } from "../resource-management/polyfill";
import { ensureTemporal } from "../time/polyfill";

export {
	type CryptoCapabilities,
	type EnsureCryptoOptions,
	ensureCrypto,
} from "../crypto/polyfill";
export {
	type EnsureResourceManagementOptions,
	ensureResourceManagement,
	type ResourceManagementCapabilities,
} from "../resource-management/polyfill";
export {
	type EnsureTemporalOptions,
	ensureTemporal,
	type TemporalCapabilities,
} from "../time/polyfill";

export type PolyfillLoader = () => Promise<unknown>;

export interface EnsurePolyfillsOptions {
	loaders?: readonly PolyfillLoader[];
}

/**
 * Loads polyfills for missing standard APIs in parallel. Native implementations are
 * left untouched. Callers that must register listeners synchronously in the
 * first turn (such as MV3 extension service workers) start this promise in
 * that turn and await it inside handlers.
 */
export async function ensurePolyfills(
	options?: EnsurePolyfillsOptions,
): Promise<void> {
	const loaders = options?.loaders ?? [
		ensureTemporal,
		ensureResourceManagement,
		ensureCrypto,
	];
	await Promise.all(loaders.map((load) => load()));
}
