import { Storage } from "happy-dom";
import { describe, expect, it } from "vitest";
import { createStorageAreaForWeb } from "../web-storage";

describe("Web Storage adapter", () => {
	it("isolates the supplied areas and treats malformed JSON as missing", async () => {
		const local = createStorageAreaForWeb(new Storage());
		const session = createStorageAreaForWeb(new Storage());
		await local.setJson("settings", { locale: "en" });
		await session.setRaw("settings", "broken");
		expect(await session.getJson("settings")).toBeNull();
		expect(await session.getRaw("settings")).toBe("broken");
		await session.clear();
		expect(await session.keys()).toEqual([]);
		expect(await local.keys()).toEqual(["settings"]);
		expect(await local.getJson("settings")).toEqual({ locale: "en" });
		await local.remove("settings");
		expect(await local.getRaw("settings")).toBeNull();
	});
});
