import { Storage } from "@ethaxon/amagi-app-core/app/ports";
import { createScopedStorageArea } from "@ethaxon/amagi-app-core/storage";
import * as Effect from "effect/Effect";
import { describe, expect, it, onTestFinished } from "vitest";
import { createExtensionAuthRecordStores } from "../../auth/record-stores";
import { ExtensionStorageApi, type ExtensionStorageApiTrait } from "../api";
import {
	createExtensionStorageService,
	ExtensionStorageLive,
} from "../extension-storage";

function storageFor(browser: ExtensionStorageApiTrait) {
	return Effect.runSync(
		Storage.pipe(
			Effect.provide(ExtensionStorageLive),
			Effect.provideService(ExtensionStorageApi, browser),
		),
	);
}

describe("extension storage service", () => {
	it("keeps session data in this context when only local storage is available", async () => {
		const local = createBrowserStorageArea();
		const browser = { storage: { local } };
		const first = storageFor(browser);
		onTestFinished(() => first.session.clear());
		expect(first.sharedSession).toBeNull();
		const page = createExtensionAuthRecordStores(first);
		await page.persistentStorage.set("login", "persisted");
		await page.sessionStorage.set("temporary", "page only");
		await first.session.setRaw("reminder", "dismissed");
		expect(await page.sessionStorage.get("temporary")).toBe("page only");
		expect([...local.values.values()]).toEqual(["persisted"]);
		const rebuilt = storageFor(browser);
		expect(await rebuilt.session.getRaw("reminder")).toBe("dismissed");
		const auth = createExtensionAuthRecordStores(rebuilt);
		expect(await auth.persistentStorage.get("login")).toBe("persisted");
		expect(await auth.sessionStorage.get("temporary")).toBe("page only");
		await first.session.clear();
		expect(await auth.persistentStorage.get("login")).toBe("persisted");
	});

	it("provides raw and json access over local and session storage scopes", async () => {
		const localStorageArea = createBrowserStorageArea();
		const sessionStorageArea = createBrowserStorageArea();
		const browser = {
			storage: { local: localStorageArea, session: sessionStorageArea },
		};
		const storageService = storageFor(browser);
		expect(storageService.sharedSession).toBe(storageService.session);

		await storageService.local.setJson("settings", {
			apiBaseUrl: "http://localhost:7800",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "info",
		});
		await storageService.local.setRaw("auth.token", "persistent-token");
		await storageService.session.setRaw("auth.token", "session-token");

		expect(await storageService.local.getJson("settings")).toEqual({
			apiBaseUrl: "http://localhost:7800",
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
			logLevel: "info",
		});
		expect(await storageService.local.getRaw("auth.token")).toBe(
			"persistent-token",
		);
		expect(await storageFor(browser).sharedSession?.getRaw("auth.token")).toBe(
			"session-token",
		);
		expect(await storageService.local.keys()).toEqual([
			"settings",
			"auth.token",
		]);
		await storageService.session.clear();
		expect(await storageService.session.keys()).toEqual([]);
		expect(await storageService.local.keys()).toEqual([
			"settings",
			"auth.token",
		]);
	});

	it("uses native getKeys() when available and batch-removes scoped session keys on clear()", async () => {
		const getCalls: unknown[] = [];
		const removeCalls: Array<string | string[]> = [];
		let getKeysCalls = 0;
		const base = createBrowserStorageArea();
		const nativeSession = {
			...base,
			async get(key?: string | string[] | Record<string, unknown> | null) {
				getCalls.push(key);
				return base.get(key);
			},
			async getKeys() {
				getKeysCalls += 1;
				return Array.from(base.values.keys());
			},
			async remove(keys: string | string[]) {
				removeCalls.push(keys);
				return base.remove(keys);
			},
		};
		const storageService = createExtensionStorageService({
			storage: { local: createBrowserStorageArea(), session: nativeSession },
		});
		const scoped = createScopedStorageArea({
			area: storageService.session,
			prefix: "view.",
		});
		await storageService.session.setRaw("keep", "1");
		await scoped.setRaw("a", "1");
		await scoped.setRaw("b", "2");

		expect(await scoped.keys()).toEqual(["a", "b"]);
		expect(getKeysCalls).toBe(1);
		expect(getCalls).toEqual([]);

		await scoped.clear();
		expect(removeCalls).toEqual([["view.a", "view.b"]]);
		expect(await scoped.keys()).toEqual([]);
		expect(await storageService.session.getRaw("keep")).toBe("1");
	});
});

function createBrowserStorageArea() {
	const values = new Map<string, unknown>();
	return {
		values,
		async get(key?: string | string[] | Record<string, unknown> | null) {
			if (typeof key === "string") {
				return { [key]: values.get(key) };
			}

			if (Array.isArray(key)) {
				return Object.fromEntries(
					key.map((entry) => [entry, values.get(entry)]),
				);
			}

			if (!key || typeof key !== "object") {
				return Object.fromEntries(values.entries());
			}

			return Object.fromEntries(
				Object.keys(key).map((entry) => [entry, values.get(entry)]),
			);
		},
		async set(items: Record<string, unknown>) {
			for (const [key, value] of Object.entries(items)) {
				values.set(key, value);
			}
		},
		async clear() {
			values.clear();
		},
		async remove(keys: string | string[]) {
			for (const key of Array.isArray(keys) ? keys : [keys]) {
				values.delete(key);
			}
		},
	};
}
