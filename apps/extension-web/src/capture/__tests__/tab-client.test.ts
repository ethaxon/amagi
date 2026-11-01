import { TabCapture } from "@ethaxon/amagi-app-core/app/ports";
import { describe, expect, it, vi } from "vitest";
import {
	createTestExtensionPageApi,
	resolveWithExtensionPageApi,
} from "../../pages/__tests__/browser-api.fixture";
import { ExtensionTabCaptureLive } from "../tab-client";

describe("tab capture", () => {
	it("reports web pages of this window only", async () => {
		const query = vi.fn(async (filter: { active?: boolean }) =>
			filter.active
				? [{ url: "chrome://settings/", title: "Settings" }]
				: [
						{ url: "https://a.example/", title: " A " },
						{ url: "chrome-extension://amagi/options.html", title: "Amagi" },
						{ url: "file:///tmp/a.html", title: "File" },
						{ title: "No address" },
						{ url: "http://b.example/" },
					],
		);
		const client = resolveWithExtensionPageApi(
			TabCapture,
			ExtensionTabCaptureLive,
			createTestExtensionPageApi({ tabs: { query } }),
		);
		await expect(client.getActiveTab()).resolves.toBeNull();
		await expect(client.listWindowTabs()).resolves.toEqual([
			{ url: "https://a.example/", title: "A" },
			{ url: "http://b.example/", title: "" },
		]);
		expect(query.mock.calls).toEqual([
			[{ active: true, currentWindow: true }],
			[{ currentWindow: true }],
		]);
	});

	it("finds nothing where the browser has no tabs", async () => {
		const client = resolveWithExtensionPageApi(
			TabCapture,
			ExtensionTabCaptureLive,
			createTestExtensionPageApi({ tabs: undefined }),
		);
		await expect(client.getActiveTab()).resolves.toBeNull();
		await expect(client.listWindowTabs()).resolves.toEqual([]);
	});
});
