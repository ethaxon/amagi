import { afterEach, describe, expect, it, vi } from "vitest";
import {
	ensureCrypto,
	ensurePolyfills,
	ensureResourceManagement,
	ensureTemporal,
	type ResourceManagementCapabilities,
} from "..";

const { temporalPolyfillLoaded, resourceManagementPolyfillLoaded } = vi.hoisted(
	() => ({
		temporalPolyfillLoaded: vi.fn(),
		resourceManagementPolyfillLoaded: vi.fn(),
	}),
);

vi.mock("@js-temporal/polyfill", async (importOriginal) => {
	temporalPolyfillLoaded();
	return await importOriginal();
});

vi.mock("../../resource-management/core-js", async (importOriginal) => {
	resourceManagementPolyfillLoaded();
	return await importOriginal();
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe("ensureTemporal", () => {
	it("keeps a native Temporal implementation", async () => {
		const nativeTemporal = Temporal;
		await ensureTemporal();
		expect(Temporal).toBe(nativeTemporal);
		expect(temporalPolyfillLoaded).not.toHaveBeenCalled();
	});

	it("installs Temporal when missing and deduplicates concurrent global calls", async () => {
		vi.stubGlobal("Temporal", undefined);
		await Promise.all([ensureTemporal(), ensureTemporal()]);
		expect(temporalPolyfillLoaded).toHaveBeenCalledOnce();
		const instant = Temporal.Instant.from("2026-12-01T00:00:00Z");
		expect(instant.add({ seconds: 30 }).toString()).toBe(
			"2026-12-01T00:00:30Z",
		);
		expect(
			Temporal.Instant.fromEpochMilliseconds(instant.epochMilliseconds).equals(
				instant,
			),
		).toBe(true);
	});

	it("delegates to a custom loader only when Temporal is absent", async () => {
		const load = vi.fn(async () => {});
		await ensureTemporal({ capabilities: { Temporal: {} }, load });
		expect(load).not.toHaveBeenCalled();

		await ensureTemporal({ capabilities: {}, load });
		expect(load).toHaveBeenCalledOnce();
	});
});

describe("ensureResourceManagement", () => {
	const fullCapabilities = (): ResourceManagementCapabilities => ({
		Symbol: {
			dispose: Symbol("dispose"),
			asyncDispose: Symbol("asyncDispose"),
		},
		DisposableStack: class {},
		AsyncDisposableStack: class {},
		SuppressedError: class {},
	});

	it("skips loading when all explicit resource management globals are present", async () => {
		const load = vi.fn(async () => {});
		await ensureResourceManagement({
			capabilities: fullCapabilities(),
			load,
		});
		expect(load).not.toHaveBeenCalled();
		expect(resourceManagementPolyfillLoaded).not.toHaveBeenCalled();
	});

	it.each([
		[
			"Symbol.dispose",
			(caps: ResourceManagementCapabilities) => {
				caps.Symbol.dispose = undefined;
			},
		],
		[
			"Symbol.asyncDispose",
			(caps: ResourceManagementCapabilities) => {
				caps.Symbol.asyncDispose = undefined;
			},
		],
		[
			"DisposableStack",
			(caps: ResourceManagementCapabilities) => {
				caps.DisposableStack = undefined;
			},
		],
		[
			"AsyncDisposableStack",
			(caps: ResourceManagementCapabilities) => {
				caps.AsyncDisposableStack = undefined;
			},
		],
		[
			"SuppressedError",
			(caps: ResourceManagementCapabilities) => {
				caps.SuppressedError = undefined;
			},
		],
	])("loads the polyfill when %s is missing", async (_name, mutate) => {
		const capabilities = fullCapabilities();
		mutate(capabilities);
		const load = vi.fn(async () => {});
		await ensureResourceManagement({ capabilities, load });
		expect(load).toHaveBeenCalledOnce();
	});

	it("loads core-js explicit resource management when missing on globalThis", async () => {
		vi.stubGlobal("DisposableStack", undefined);
		vi.stubGlobal("AsyncDisposableStack", undefined);
		vi.stubGlobal("SuppressedError", undefined);
		await Promise.all([ensureResourceManagement(), ensureResourceManagement()]);
		expect(resourceManagementPolyfillLoaded).toHaveBeenCalledOnce();
		expect(typeof globalThis.DisposableStack).toBe("function");
		expect(typeof globalThis.AsyncDisposableStack).toBe("function");
		expect(typeof globalThis.SuppressedError).toBe("function");
		expect(typeof Symbol.dispose).toBe("symbol");
		expect(typeof Symbol.asyncDispose).toBe("symbol");

		const disposed: string[] = [];
		const stack = new globalThis.DisposableStack();
		stack.defer(() => disposed.push("a"));
		stack.defer(() => disposed.push("b"));
		stack.dispose();
		expect(disposed).toEqual(["b", "a"]);
	});
});

describe("ensurePolyfills", () => {
	it("runs all configured polyfill loaders in parallel", async () => {
		const order: string[] = [];
		let releaseFirst!: () => void;
		const firstStarted = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});
		const first = vi.fn(async () => {
			order.push("first:start");
			await firstStarted;
			order.push("first:end");
		});
		const second = vi.fn(async () => {
			order.push("second:start");
			releaseFirst();
			order.push("second:end");
		});

		await ensurePolyfills({ loaders: [first, second] });
		expect(first).toHaveBeenCalledOnce();
		expect(second).toHaveBeenCalledOnce();
		expect(order).toEqual([
			"first:start",
			"second:start",
			"second:end",
			"first:end",
		]);
	});

	it("installs missing default polyfills before application startup", async () => {
		vi.stubGlobal("Temporal", undefined);
		const start = vi.fn(async () => {
			expect(
				Temporal.Instant.from("2026-12-01T00:00:00Z").epochMilliseconds,
			).toBe(1796083200000);
			expect(typeof globalThis.DisposableStack).toBe("function");
			expect(typeof globalThis.crypto.subtle.digest).toBe("function");
			expect(typeof globalThis.crypto.randomUUID).toBe("function");
		});

		await ensurePolyfills();
		expect(globalThis.Temporal).toBeDefined();
		await start();
		expect(start).toHaveBeenCalledOnce();
		expect(typeof ensureCrypto).toBe("function");
	});
});
