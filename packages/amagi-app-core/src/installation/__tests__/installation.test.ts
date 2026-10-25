import { describe, expect, it } from "vitest";
import { createMemoryStorageArea } from "../../storage";
import { ClientApp, loadInstallationForWeb } from "..";

describe("spoke client", () => {
	it("separates spokes and apps while reusing a spoke across sessions", async () => {
		const storage = createMemoryStorageArea();
		const dashboard = await loadInstallationForWeb({
			clientApp: ClientApp.Dashboard,
			storage,
		});
		expect(
			await loadInstallationForWeb({
				clientApp: ClientApp.Dashboard,
				storage,
			}),
		).toEqual(dashboard);
		expect(
			(
				await loadInstallationForWeb({
					clientApp: ClientApp.Extension,
					storage,
				})
			).installationId,
		).not.toBe(dashboard.installationId);
		expect(
			(
				await loadInstallationForWeb({
					clientApp: ClientApp.Dashboard,
					storage: createMemoryStorageArea(),
				})
			).installationId,
		).not.toBe(dashboard.installationId);
	});
});
