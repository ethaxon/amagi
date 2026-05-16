import { describe, expect, it } from "vitest";

import {
	dashboardLibrariesQueryOptions,
	dashboardQueryKeys,
} from "../app/query-options";

describe("dashboard query options", () => {
	it("defines stable keys for route loaders and query preloading", async () => {
		const client = {
			listLibraries: async () => [
				{
					id: "library-1",
					kind: "normal",
					name: "Default",
					currentRevisionClock: 1,
					createdAt: "2026-05-20T00:00:00Z",
					updatedAt: "2026-05-20T00:00:00Z",
				},
			],
		};

		const options = dashboardLibrariesQueryOptions(client);
		expect(options.queryKey).toEqual(dashboardQueryKeys.libraries);
		const queryFn = options.queryFn;
		if (!queryFn) {
			throw new Error("queryFn was not created");
		}
		await expect((queryFn as () => Promise<unknown>)()).resolves.toEqual([
			expect.objectContaining({ id: "library-1" }),
		]);
	});
});
