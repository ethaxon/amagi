import { describe, expect, it } from "vitest";

import { detectWebExtCapabilities } from "../index";

describe("detectWebExtCapabilities", () => {
	it("falls back when browser extension APIs are missing", async () => {
		await expect(detectWebExtCapabilities({})).resolves.toMatchObject({
			canReadBookmarks: false,
			canWriteBookmarks: false,
			canUseStorage: false,
			browserFamily: "unknown",
		});
	});

	it("detects full Chrome-like bookmark storage support", async () => {
		await expect(
			detectWebExtCapabilities({
				chrome: {
					runtime: {
						getManifest() {
							return { manifest_version: 3 };
						},
					},
				},
				bookmarks: {
					async getTree() {
						return [];
					},
					async create() {
						return { id: "1" };
					},
					async update(id) {
						return { id };
					},
					async move(id) {
						return { id };
					},
					async remove() {},
				},
				storage: {
					local: {
						async get() {
							return {};
						},
						async set() {},
					},
				},
			}),
		).resolves.toEqual({
			canReadBookmarks: true,
			canWriteBookmarks: true,
			canUseStorage: true,
			browserFamily: "chrome",
			manifestVersion: 3,
		});
	});

	it("detects bookmarks storage firefox and manifest version", async () => {
		const capabilities = await detectWebExtCapabilities({
			bookmarks: {
				async getTree() {
					return [];
				},
				async create() {
					return { id: "1" };
				},
				async update(id) {
					return { id };
				},
				async move(id) {
					return { id };
				},
				async removeTree() {},
			},
			storage: {
				local: {
					async get() {
						return {};
					},
					async set() {},
				},
			},
			runtime: {
				async getBrowserInfo() {
					return { name: "Firefox" };
				},
				getManifest() {
					return { manifest_version: 2 };
				},
			},
		});

		expect(capabilities).toEqual({
			canReadBookmarks: true,
			canWriteBookmarks: true,
			canUseStorage: true,
			browserFamily: "firefox",
			manifestVersion: 2,
		});
	});

	it("detects Safari-like degraded bookmark support", async () => {
		await expect(
			detectWebExtCapabilities({
				bookmarks: {
					async getTree() {
						return [];
					},
					async create() {
						return { id: "1" };
					},
					async update(id) {
						return { id };
					},
					async move(id) {
						return { id };
					},
				},
				storage: {
					local: {
						async get() {
							return {};
						},
						async set() {},
					},
				},
				runtime: {
					async getBrowserInfo() {
						return { name: "Safari" };
					},
					getManifest() {
						return { manifest_version: 3 };
					},
				},
			}),
		).resolves.toEqual({
			canReadBookmarks: true,
			canWriteBookmarks: false,
			canUseStorage: true,
			browserFamily: "safari",
			manifestVersion: 3,
		});
	});

	it("falls back when runtime browser info or manifest APIs throw", async () => {
		await expect(
			detectWebExtCapabilities({
				runtime: {
					async getBrowserInfo() {
						throw new Error("browser info blocked");
					},
					getManifest() {
						throw new Error("manifest blocked");
					},
				},
				bookmarks: {
					async getTree() {
						return [];
					},
					async create() {
						return { id: "1" };
					},
					async update(id) {
						return { id };
					},
					async move(id) {
						return { id };
					},
					async removeTree() {},
				},
			}),
		).resolves.toMatchObject({
			canReadBookmarks: true,
			canWriteBookmarks: true,
			canUseStorage: false,
			browserFamily: "unknown",
			manifestVersion: undefined,
		});
	});
});
