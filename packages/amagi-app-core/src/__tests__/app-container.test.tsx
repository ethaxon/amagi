// @vitest-environment happy-dom

import { cleanup, render } from "@solidjs/testing-library";
import type { Layer } from "effect";
import { Observable } from "rxjs";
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
	type AppHost,
	type AppHostOptions,
	AppServicesProvider,
	type appDomainLayer,
	createAppContainer,
	useAppServices,
} from "../infra/app";
import { createTestSnapshot, testHostOptions } from "./host-fixtures";

function Home() {
	return <span>{useAppServices().hostConfig.authenticatedHomePath}</span>;
}

afterEach(() => {
	cleanup();
});

describe("app container", () => {
	it("requires explicit host capabilities, including unsupported manual sync", () => {
		expectTypeOf<
			Layer.Services<typeof appDomainLayer>
		>().toEqualTypeOf<AppHost>();
		expectTypeOf<
			Omit<AppHostOptions, "manualSync">
		>().not.toExtend<AppHostOptions>();
		expectTypeOf<
			Omit<AppHostOptions, "createAuthEntry">
		>().not.toExtend<AppHostOptions>();
	});
	it("seeds and releases each host once and isolates independent containers", async () => {
		const snapshot = createTestSnapshot();
		const settingsInitializer = vi.fn(() => snapshot.settings);
		const host = { ...testHostOptions({ snapshot }), settingsInitializer };
		const first = createAppContainer(host);
		const second = createAppContainer(host);
		onTestFinished(() => second.dispose());
		const a = await first.ready;
		const b = await second.ready;
		expect(await first.ready).toBe(a);
		expect(a.settings).not.toBe(b.settings);
		expect(settingsInitializer).toHaveBeenCalledTimes(2);
		const closed = vi.fn();
		a.endpoints.snapshot$.subscribe({ complete: closed });
		await first.dispose();
		await first.dispose();
		expect(closed).toHaveBeenCalledOnce();
		await expect(b.settings.whenSettingsReady()).resolves.toMatchObject({
			selectedAuthSource: "default",
		});
	});
	it("releases allocated services if a host adapter fails to construct", async () => {
		const released = vi.fn();
		const appContainer = createAppContainer({
			...testHostOptions({ snapshot: createTestSnapshot() }),
			settingsInitializer: () => new Observable<never>(() => released),
			createDashboardClient: () => {
				throw new Error("adapter failed");
			},
		});
		await expect(appContainer.ready).rejects.toThrow("adapter failed");
		expect(released).toHaveBeenCalledOnce();
	});
	it("renders host configuration from the same service graph and diagnoses a missing UI boundary", async () => {
		const appContainer = createAppContainer({
			...testHostOptions({ snapshot: createTestSnapshot() }),
			hostConfig: { authenticatedHomePath: "/sync" },
		});
		onTestFinished(() => appContainer.dispose());
		const services = await appContainer.ready;
		expect(services.hostConfig.shellTitle).toBe("Bookmark control plane");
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
