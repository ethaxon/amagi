import { OriginPermission } from "@ethaxon/amagi-app-core/app/ports";
import { describe, expect, it, vi } from "vitest";
import {
	createTestExtensionPageApi,
	resolveWithExtensionPageApi,
} from "../../pages/__tests__/browser-api.fixture";
import { ExtensionOriginPermissionLive } from "../origin";

describe("origin permission", () => {
	const origins = { origins: ["https://amagi.example/*"] };

	it("asks for exactly one host, without its port, before awaiting anything", async () => {
		const contains = vi.fn(async () => false);
		const request = vi.fn(async () => true);
		const granted = resolveWithExtensionPageApi(
			OriginPermission,
			ExtensionOriginPermissionLive,
			createTestExtensionPageApi({
				permissions: { contains, request },
			}),
		)("https://amagi.example:8443");
		expect(request.mock.calls).toEqual([[origins]]);
		await expect(granted).resolves.toBe(true);
	});

	it("reports a refusal", async () => {
		await expect(
			resolveWithExtensionPageApi(
				OriginPermission,
				ExtensionOriginPermissionLive,
				createTestExtensionPageApi({
					permissions: {
						contains: async () => false,
						request: async () => false,
					},
				}),
			)("https://amagi.example"),
		).resolves.toBe(false);
	});

	it.each([
		true,
		false,
	])("falls back to what is already granted (%s) where it may not prompt", async (granted) => {
		const contains = vi.fn(async () => granted);
		await expect(
			resolveWithExtensionPageApi(
				OriginPermission,
				ExtensionOriginPermissionLive,
				createTestExtensionPageApi({
					permissions: {
						contains,
						request: async () => {
							throw new Error("must be called during a user gesture");
						},
					},
				}),
			)("https://amagi.example"),
		).resolves.toBe(granted);
		expect(contains).toHaveBeenCalledWith(origins);
	});
});
