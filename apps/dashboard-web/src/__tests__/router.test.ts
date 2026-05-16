import { describe, expect, it } from "vitest";

import { dashboardShellRoutes } from "../app/route-model";

describe("dashboard route shell", () => {
	it("keeps primary Iter18 surfaces in the SPA route model", () => {
		expect(dashboardShellRoutes.map((route) => route.id)).toEqual([
			"libraries",
			"search",
			"sync",
			"transfers",
			"settings",
			"vault",
			"conflicts",
		]);
		expect(
			dashboardShellRoutes.find((route) => route.id === "vault"),
		).toMatchObject({
			disabled: true,
		});
	});
});
