import { expect, it, vi } from "vitest";
import {
	createMemoryStorageArea,
	type StorageArea,
} from "../../storage/service";
import { LoginSessionStorage } from "../login-session-storage";

const identity = {
	apiBaseUrl: "https://a.example/",
	oidcSource: "work",
	subject: "alice",
};
const options = { identity, namespace: "view" };
const loginStorage = (area: StorageArea) =>
	new LoginSessionStorage({
		area,
		crypto: { randomUuid: () => crypto.randomUUID() },
	});

it.each([
	{ oidcSource: "other" },
	{ apiBaseUrl: "https://other.example/" },
	{ subject: "bob" },
])("isolates %o even without a sign-out notification", async (change) => {
	const storage = loginStorage(createMemoryStorageArea());
	const first = await storage.open(options);
	await first?.area.setRaw("entry", "typed");
	const other = await storage.open({
		...options,
		identity: { ...identity, ...change },
	});
	expect(await other?.area.keys()).toEqual([]);
	await other?.area.setRaw("entry", "other");
	expect(await first?.area.getRaw("entry")).toBe("typed");
});

it("confines clear to a single consumer and removes all login data on sign-out elsewhere", async () => {
	const area = createMemoryStorageArea();
	await area.setRaw("unrelated", "kept");
	const popup = loginStorage(area);
	const first = await popup.open(options);
	const other = await popup.open({ ...options, namespace: "view.other" });
	await first?.area.setRaw("entry", "typed");
	await other?.area.setRaw("entry", "other");
	await first?.area.clear();
	expect(await other?.area.getRaw("entry")).toBe("other");
	await first?.area.setRaw("entry", "typed");
	loginStorage(area).invalidate();
	await vi.waitFor(async () => expect(await first?.isCurrent()).toBe(false));
	await vi.waitFor(async () => expect(await other?.area.keys()).toEqual([]));
	expect(await first?.area.keys()).toEqual([]);
	expect(await area.getRaw("unrelated")).toBe("kept");
});

it("isolates delayed writes after the same principal signs in again even when removal fails", async () => {
	const area = createMemoryStorageArea();
	const old = await loginStorage(area).open(options);
	await old?.area.setRaw("entry", "old");
	area.remove = async () => {
		throw new Error("storage unavailable");
	};
	const optionsPage = loginStorage(area);
	optionsPage.invalidate();
	const next = await optionsPage.open(options);
	expect(await old?.isCurrent()).toBe(false);
	expect(await next?.area.keys()).toEqual([]);
	await next?.area.setRaw("entry", "new");
	await old?.area.setRaw("entry", "late");
	const reopened = await loginStorage(area).open(options);
	expect(await reopened?.area.getRaw("entry")).toBe("new");
});
