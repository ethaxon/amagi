import { createMemoryStorageArea } from "@ethaxon/amagi-app-core/storage";
import { describe, expect, it } from "vitest";
import { createSyncStorage } from "../storage";

describe("extension sync state", () => {
	it("restores peer identities and fills absent pending plans", async () => {
		const local = createMemoryStorageArea();
		await local.setJson("amagi.sync.state", { peerId: "peer-1" });
		const storage = createSyncStorage(local);
		const state = await storage.loadState();
		expect(state).toMatchObject({ peerId: "peer-1", pendingPlans: {} });
		await storage.saveState({ ...state, spokeId: "spoke-1" });
		expect(await createSyncStorage(local).loadState()).toMatchObject({
			spokeId: "spoke-1",
			peerId: "peer-1",
		});
	});
	it("ignores malformed state without clearing other settings", async () => {
		const local = createMemoryStorageArea();
		await local.setJson("amagi.sync.state", "not-an-object");
		await local.setRaw("settings", "kept");
		expect(await createSyncStorage(local).loadState()).toMatchObject({
			peerId: null,
			pendingPlans: {},
		});
		expect(await local.getRaw("settings")).toBe("kept");
	});
});
