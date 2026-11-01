import { expect, it } from "vitest";
import { createMemoryStorageArea, createStorageService } from "../service";

it("keeps independent fallback namespaces across rebuilds until the realm ends", async () => {
	const capabilities = {
		realm: createMemoryStorageArea(),
		local: null,
		session: null,
	};
	const first = createStorageService(capabilities);
	await first.local.setRaw("key", "local");
	await first.session.setRaw("key", "session");
	await first.realm.setRaw("key", "realm");
	await first.realm.setRaw("session.key", "nested");

	const rebuilt = createStorageService(capabilities);
	expect(rebuilt.sharedSession).toBeNull();
	expect(await rebuilt.local.keys()).toEqual(["key"]);
	expect(await rebuilt.session.keys()).toEqual(["key"]);
	expect(await rebuilt.realm.keys()).toEqual(["key", "session.key"]);
	expect(await rebuilt.local.getRaw("key")).toBe("local");
	expect(await rebuilt.session.getRaw("key")).toBe("session");
	expect(await rebuilt.realm.getRaw("key")).toBe("realm");

	const fresh = createStorageService({
		...capabilities,
		realm: createMemoryStorageArea(),
	});
	expect(await fresh.local.keys()).toEqual([]);
	expect(await fresh.session.keys()).toEqual([]);
	expect(await fresh.realm.keys()).toEqual([]);

	await rebuilt.session.clear();
	expect(await first.session.keys()).toEqual([]);
	expect(await first.realm.getRaw("session.key")).toBe("nested");
	await first.realm.clear();
	expect(await rebuilt.local.getRaw("key")).toBe("local");
});

it("shares a host session across realms without sharing their memory", async () => {
	const session = { area: createMemoryStorageArea(), shared: true };
	const page = createStorageService({
		realm: createMemoryStorageArea(),
		local: null,
		session,
	});
	const worker = createStorageService({
		realm: createMemoryStorageArea(),
		local: null,
		session,
	});
	await page.realm.setRaw("key", "page");
	await page.session.setRaw("key", "shared");
	expect(worker.sharedSession).toBe(worker.session);
	expect(await worker.sharedSession?.getRaw("key")).toBe("shared");
	expect(await worker.realm.getRaw("key")).toBeNull();
	await worker.session.clear();
	expect(await page.realm.getRaw("key")).toBe("page");
});
