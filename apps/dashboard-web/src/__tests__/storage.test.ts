import { Storage } from "@ethaxon/amagi-app-core/app/ports";
import * as Effect from "effect/Effect";
import { Storage as WebStorage } from "happy-dom";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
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
	onTestFinished(() => service.realm.clear());
	onTestFinished(() => service.session.clear());
	await service.realm.setRaw("key", "document");
	await service.local.setRaw("key", "persisted");
	await service.session.setRaw("key", "temporary");
	expect(persistent.getItem("key")).toBe("persisted");
	expect(await service.session.getRaw("key")).toBe("temporary");
	const rebuilt = await Effect.runPromise(
		Effect.provide(Storage, DashboardStorageLive),
	);
	expect(rebuilt.sharedSession).toBeNull();
	expect(await rebuilt.session.getRaw("key")).toBe("temporary");
	await rebuilt.session.clear();
	expect(await rebuilt.realm.getRaw("key")).toBe("document");
	await rebuilt.realm.clear();
	expect(persistent.getItem("key")).toBe("persisted");
});

it("keeps the native tab session private when local storage is unavailable", async () => {
	const session = new WebStorage();
	vi.stubGlobal("localStorage", undefined);
	vi.stubGlobal("sessionStorage", session);
	const storage = await Effect.runPromise(
		Effect.provide(Storage, DashboardStorageLive),
	);
	onTestFinished(() => storage.local.clear());
	expect(storage.sharedSession).toBeNull();
	await storage.session.setRaw("key", "tab");
	await storage.local.setRaw("key", "temporary");
	const rebuilt = await Effect.runPromise(
		Effect.provide(Storage, DashboardStorageLive),
	);
	expect(await rebuilt.local.getRaw("key")).toBe("temporary");
	expect(session.getItem("key")).toBe("tab");
});
