import { firstValueFrom, timeout } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import { createAppCoreDestroyRef } from "../infra/app";

describe("AppCoreDestroyRef", () => {
	it("notifies late destroyed$ subscribers after destroy has already fired", async () => {
		const destroyRef = createAppCoreDestroyRef();

		destroyRef.destroy();

		await expect(
			firstValueFrom(destroyRef.destroyed$.pipe(timeout(50))),
		).resolves.toBeUndefined();
	});

	it("invokes onDestroy callbacks even when registered after destroy", () => {
		const destroyRef = createAppCoreDestroyRef();
		const callback = vi.fn();

		destroyRef.destroy();
		destroyRef.onDestroy(callback);

		expect(callback).toHaveBeenCalledTimes(1);
	});
});
