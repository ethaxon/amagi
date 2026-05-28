import { describe, expect, it } from "vitest";

import { createWebExtStorage } from "../index";

describe("createWebExtStorage", () => {
	it("round-trips sync state", async () => {
		const bucket: Record<string, unknown> = {};
		const storage = createWebExtStorage({
			storageArea: {
				async get(key) {
					if (typeof key === "string") {
						return { [key]: bucket[key] };
					}
					return bucket;
				},
				async set(items) {
					Object.assign(bucket, items);
				},
			},
		});

		const initial = await storage.loadState();
		expect(initial.browserClientId).toBeNull();

		await storage.saveState({
			...initial,
			browserClientId: "client-1",
			mappingsByClientExternalId: { local: "server" },
		});

		const restored = await storage.loadState();
		expect(restored.browserClientId).toBe("client-1");
		expect(restored.mappingsByClientExternalId.local).toBe("server");
	});

	it("merges missing fields with explicit default state", async () => {
		const storage = createWebExtStorage({
			storageArea: {
				async get(key) {
					return {
						[String(key)]: {
							browserClientId: "client-1",
							cursorsByLibraryId: {
								"library-1": {
									browserClientId: "client-1",
									libraryId: "library-1",
									lastAppliedClock: 3,
									lastAckRevId: "rev-3",
									lastSyncAt: null,
								},
							},
						},
					};
				},
				async set() {
					throw new Error("not used");
				},
			},
		});

		await expect(storage.loadState()).resolves.toMatchObject({
			browserClientId: "client-1",
			selectedProfileId: null,
			mappingsByClientExternalId: {},
			cursorsByLibraryId: {
				"library-1": {
					lastAppliedClock: 3,
				},
			},
			pendingPreview: null,
			pendingRecovery: null,
		});
	});

	it("falls back to an empty state for corrupted stored shapes", async () => {
		const storage = createWebExtStorage({
			storageArea: {
				async get(key) {
					return { [String(key)]: "not-an-object" };
				},
				async set() {
					throw new Error("not used");
				},
			},
		});

		await expect(storage.loadState()).resolves.toMatchObject({
			browserClientId: null,
			selectedProfileId: null,
			mappingsByClientExternalId: {},
			cursorsByLibraryId: {},
			pendingPreview: null,
			pendingRecovery: null,
		});
	});
});
