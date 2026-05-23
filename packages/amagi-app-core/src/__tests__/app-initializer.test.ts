import {
	InjectionToken,
	type Injector,
	inject,
	ReflectiveInjector,
} from "injection-js";
import { Observable } from "rxjs";
import { describe, expect, it, vi } from "vitest";

import { provideAppInitializer, runAppInitializers } from "../infra/app";

const APP_CORE_TEST_VALUE = new InjectionToken<string>("APP_CORE_TEST_VALUE");
const observableInitializerSpy = vi.fn<(value: string) => void>();

function createInitializerHarness(): Injector {
	return ReflectiveInjector.resolveAndCreate([
		{ provide: APP_CORE_TEST_VALUE, useValue: "ready" },
		provideAppInitializer(() => {
			const value = inject(APP_CORE_TEST_VALUE);
			initializerSpy(value);
		}),
		provideAppInitializer(async () => {
			const value = inject(APP_CORE_TEST_VALUE);
			await Promise.resolve();
			asyncInitializerSpy(value);
		}),
		provideAppInitializer(() => {
			const value = inject(APP_CORE_TEST_VALUE);
			return new Observable<void>((subscriber) => {
				queueMicrotask(() => {
					observableInitializerSpy(value);
					subscriber.complete();
				});
			});
		}),
	]);
}

const initializerSpy = vi.fn<(value: string) => void>();
const asyncInitializerSpy = vi.fn<(value: string) => void>();

describe("provideAppInitializer", () => {
	it("runs registered initializers in injection context and waits for async completion", async () => {
		initializerSpy.mockReset();
		asyncInitializerSpy.mockReset();
		observableInitializerSpy.mockReset();
		const injector = createInitializerHarness();

		await runAppInitializers(injector);

		expect(initializerSpy).toHaveBeenCalledTimes(1);
		expect(asyncInitializerSpy).toHaveBeenCalledTimes(1);
		expect(observableInitializerSpy).toHaveBeenCalledTimes(1);
		expect(initializerSpy).toHaveBeenCalledWith("ready");
		expect(asyncInitializerSpy).toHaveBeenCalledWith("ready");
		expect(observableInitializerSpy).toHaveBeenCalledWith("ready");
	});

	it("reruns the registered initializers whenever the host triggers them again", async () => {
		initializerSpy.mockReset();
		asyncInitializerSpy.mockReset();
		observableInitializerSpy.mockReset();
		const injector = createInitializerHarness();

		await runAppInitializers(injector);
		await runAppInitializers(injector);

		expect(initializerSpy).toHaveBeenCalledTimes(2);
		expect(asyncInitializerSpy).toHaveBeenCalledTimes(2);
		expect(observableInitializerSpy).toHaveBeenCalledTimes(2);
	});
});
