export interface TemporalCapabilities {
	Temporal?: unknown;
}

export interface EnsureTemporalOptions {
	capabilities?: TemporalCapabilities;
	load?: () => Promise<unknown>;
}

let pendingGlobalTemporal: Promise<void> | undefined;

async function installTemporal(
	capabilities: TemporalCapabilities,
): Promise<void> {
	const { Temporal } = await import("@js-temporal/polyfill");
	if (capabilities.Temporal === undefined) {
		Object.defineProperty(capabilities, "Temporal", {
			value: Temporal,
			configurable: true,
			writable: true,
		});
	}
}

/**
 * Ensures `Temporal` is available on the target realm, dynamically loading the
 * packaged `@js-temporal/polyfill` only when no native implementation exists.
 */
export async function ensureTemporal(
	options?: EnsureTemporalOptions,
): Promise<void> {
	const capabilities = options?.capabilities ?? globalThis;
	if (capabilities.Temporal !== undefined) {
		return;
	}
	if (options?.load) {
		await options.load();
		return;
	}
	if (capabilities === globalThis) {
		pendingGlobalTemporal ??= installTemporal(capabilities).finally(() => {
			pendingGlobalTemporal = undefined;
		});
		await pendingGlobalTemporal;
		return;
	}
	await installTemporal(capabilities);
}
