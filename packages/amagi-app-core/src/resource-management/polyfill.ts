export interface ResourceManagementCapabilities {
	Symbol: {
		dispose?: symbol;
		asyncDispose?: symbol;
	};
	DisposableStack?: unknown;
	AsyncDisposableStack?: unknown;
	SuppressedError?: unknown;
}

export interface EnsureResourceManagementOptions {
	capabilities?: ResourceManagementCapabilities;
	load?: () => Promise<unknown>;
}

let pendingGlobalResourceManagement: Promise<void> | undefined;

async function installResourceManagement(): Promise<void> {
	await import("./core-js");
}

/**
 * Ensures TC39 Explicit Resource Management globals (`Symbol.dispose`,
 * `Symbol.asyncDispose`, `DisposableStack`, `AsyncDisposableStack`, and
 * `SuppressedError`) are available, dynamically loading `core-js` polyfills
 * only when any of them is missing.
 */
export async function ensureResourceManagement(
	options?: EnsureResourceManagementOptions,
): Promise<void> {
	const capabilities = options?.capabilities ?? globalThis;
	if (
		capabilities.Symbol.dispose !== undefined &&
		capabilities.Symbol.asyncDispose !== undefined &&
		capabilities.DisposableStack !== undefined &&
		capabilities.AsyncDisposableStack !== undefined &&
		capabilities.SuppressedError !== undefined
	) {
		return;
	}
	if (options?.load) {
		await options.load();
		return;
	}
	if (capabilities === globalThis) {
		pendingGlobalResourceManagement ??= installResourceManagement().finally(
			() => {
				pendingGlobalResourceManagement = undefined;
			},
		);
		await pendingGlobalResourceManagement;
		return;
	}
	await installResourceManagement();
}
