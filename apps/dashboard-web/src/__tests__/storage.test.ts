import { Storage } from "@ethaxon/amagi-app-core/app/ports";
import * as Effect from "effect/Effect";
import { Storage as WebStorage } from "happy-dom";
import { afterEach, expect, it, vi } from "vitest";
import { DashboardStorageLive } from "../app/storage";

afterEach(() => {
	vi.unstubAllGlobals();
});
it("keeps persistent storage when the session area is unavailable", async () => {
	const persistent = new WebStorage();
	vi.stubGlobal("localStorage", persistent);
	vi.stubGlobal("sessionStorage", undefined);
	const service = await Effect.runPromise(
		Effect.provide(Storage, DashboardStorageLive),
	);
	await service.local.setRaw("key", "persisted");
	await service.session.setRaw("key", "temporary");
	expect(persistent.getItem("key")).toBe("persisted");
	expect(await service.session.getRaw("key")).toBe("temporary");
});
