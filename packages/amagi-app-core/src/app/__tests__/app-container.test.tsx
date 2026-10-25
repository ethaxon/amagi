// @vitest-environment happy-dom

import { cleanup, render } from "@solidjs/testing-library";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
	afterEach,
	describe,
	expect,
	expectTypeOf,
	it,
	onTestFinished,
	vi,
} from "vitest";
import {
	createTestSnapshot,
	testHostConfig,
	testHostLayer,
} from "../../testing/host.fixture";
import {
	ApiClient,
	type AppHostLayer,
	AppServicesProvider,
	type AuthEntryFactory,
	type appDomainLayer,
	createAppContainer,
	type HostConfig,
	Lifetime,
	LocalBookmarkSync,
	type RequiredHostService,
	ScheduledSync,
	type Settings,
	type Storage,
	useAppServices,
} from "..";

function Home() {
	return <span>{useAppServices().hostConfig.authenticatedHomePath}</span>;
}

afterEach(() => {
	cleanup();
});

describe("app container", () => {
	it("requires explicit host capabilities, including unsupported manual sync", () => {
		// Defaulted ports are references, so consuming them adds no requirement.
		expectTypeOf<Layer.Services<typeof appDomainLayer>>().toEqualTypeOf<
			RequiredHostService | Lifetime
		>();
		expectTypeOf<Layer.Layer<RequiredHostService>>().toExtend<AppHostLayer>();
		expectTypeOf<
			Layer.Layer<Exclude<RequiredHostService, LocalBookmarkSync>>
		>().not.toExtend<AppHostLayer>();
		expectTypeOf<
			Layer.Layer<Exclude<RequiredHostService, AuthEntryFactory>>
		>().not.toExtend<AppHostLayer>();
		expectTypeOf<
			Layer.Layer<Exclude<RequiredHostService, Storage>>
		>().not.toExtend<AppHostLayer>();
		expectTypeOf<
			Layer.Layer<Exclude<RequiredHostService, HostConfig>>
		>().not.toExtend<AppHostLayer>();
		// Host adapters can use the application lifetime before the domain is built.
		expectTypeOf<
			Layer.Layer<RequiredHostService, never, Lifetime>
		>().toExtend<AppHostLayer>();
		expectTypeOf<
			Layer.Layer<RequiredHostService, never, Settings>
		>().not.toExtend<AppHostLayer>();
	});
	it("seeds and releases each host once and isolates independent containers", async () => {
		const snapshot = createTestSnapshot();
		const settingsInitializer = vi.fn(() => snapshot.settings);
		const host = testHostLayer({ snapshot, settingsInitializer });
		await using first = createAppContainer(host);
		await using second = createAppContainer(host);
		const a = await first.ready;
		const b = await second.ready;
		expect(await first.ready).toBe(a);
		expect(a.settings).not.toBe(b.settings);
		expect(settingsInitializer).toHaveBeenCalledTimes(2);
		const closed = vi.fn();
		a.serverConnection.snapshot$.subscribe({ complete: closed });
		await first[Symbol.asyncDispose]();
		await first[Symbol.asyncDispose]();
		expect(closed).toHaveBeenCalledOnce();
		await expect(b.settings.whenSettingsReady()).resolves.toMatchObject({
			selectedAuthSource: "default",
		});
	});
	it("shares one API client binding across UI consumers of the same connection", async () => {
		const createApiClient = vi.fn(() => null);
		await using appContainer = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot(),
				apiClient: createApiClient,
			}),
		);
		const services = await appContainer.ready;
		function Consumer() {
			const { apiClient } = useAppServices();
			return <span>{apiClient() ? "ready" : "unavailable"}</span>;
		}
		const view = render(() => (
			<AppServicesProvider services={services}>
				<Consumer />
				<Consumer />
			</AppServicesProvider>
		));
		await vi.waitFor(() =>
			expect(view.getAllByText("unavailable")).toHaveLength(2),
		);
		expect(createApiClient).toHaveBeenCalledOnce();
	});
	it("starts with host HTTP while the realm has no fetch", async () => {
		vi.stubGlobal("fetch", undefined);
		onTestFinished(() => {
			vi.unstubAllGlobals();
		});
		await using container = createAppContainer(
			testHostLayer({ snapshot: createTestSnapshot() }),
		);
		const services = await container.ready;
		await expect(services.settings.whenSettingsReady()).resolves.toMatchObject({
			selectedAuthSource: "default",
		});
	});
	it("lets a host layer override domain defaults", async () => {
		const apiClient = () => null;
		await using appContainer = createAppContainer(
			Layer.merge(
				testHostLayer({ snapshot: createTestSnapshot() }),
				Layer.succeed(ApiClient, apiClient),
			),
		);
		const services = await appContainer.ready;
		expect(services.createApiClient).toBe(apiClient);
		expect(services.localBookmarkSync).toBeNull();
		expect(services.scheduledSync).toBeNull();
		expect(services.tabCapture).toBeNull();
	});
	it("lets a host layer override a defaulted port", async () => {
		const scheduledSync = {
			readStatus: vi.fn(),
			scanNow: vi.fn(),
			updateSchedule: vi.fn(),
		};
		await using appContainer = createAppContainer(
			Layer.merge(
				testHostLayer({ snapshot: createTestSnapshot() }),
				Layer.succeed(ScheduledSync, scheduledSync),
			),
		);
		expect((await appContainer.ready).scheduledSync).toBe(scheduledSync);
	});
	it("releases allocated services if a host adapter fails to construct", async () => {
		const released = vi.fn();
		const failingLocalBookmarkSync = Layer.effect(
			LocalBookmarkSync,
			Effect.gen(function* () {
				(yield* Lifetime).onDestroy(released);
				return yield* Effect.fail(new Error("adapter failed"));
			}),
		);
		const appContainer = createAppContainer(
			Layer.merge(
				testHostLayer({ snapshot: createTestSnapshot() }),
				failingLocalBookmarkSync,
			),
		);
		await expect(appContainer.ready).rejects.toThrow("adapter failed");
		expect(released).toHaveBeenCalledOnce();
	});
	it("renders host configuration from the same service graph and diagnoses a missing UI boundary", async () => {
		await using appContainer = createAppContainer(
			testHostLayer({
				snapshot: createTestSnapshot(),
				hostConfig: { authenticatedHomePath: "/sync" },
			}),
		);
		const services = await appContainer.ready;
		expect(services.hostConfig.surfaceName).toBe(testHostConfig.surfaceName);
		const { container } = render(() => (
			<AppServicesProvider services={services}>
				<Home />
			</AppServicesProvider>
		));
		expect(container.innerHTML).toContain("/sync");
		expect(() => render(() => <Home />)).toThrow(
			"App services are not available",
		);
	});
});
