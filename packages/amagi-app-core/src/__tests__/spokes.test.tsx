// @vitest-environment happy-dom

import { fireEvent, screen, within } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { rebuildEvent, renderApp, testSpoke } from "../testing/app.fixture";

describe("Spokes route", () => {
	it("shows each peer's profiles, library progress, and open conflicts", async () => {
		const app = await renderApp({
			path: "/spokes",
			client: { listSpokes: async () => [testSpoke] },
		});
		expect(await screen.findByText("MacBook Pro")).toBeTruthy();
		expect(screen.getByText("macOS, desktop, standard trust")).toBeTruthy();
		expect(screen.getByText(/Reads and writes bookmarks/)).toBeTruthy();
		expect(screen.getByText("12 / 15")).toBeTruthy();
		expect(screen.getByText("3 behind")).toBeTruthy();
		const profile = screen.getByRole("link", { name: "Desktop browsers" });
		expect(profile.getAttribute("href")).toBe("/sync?profileId=profile-1");
		expect(profile.parentElement?.textContent).toContain("Default");
		expect(
			screen
				.getByRole("link", { name: "2 open conflicts" })
				.getAttribute("href"),
		).toBe("/conflicts");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("says how a spoke gets listed when there is none", async () => {
		await renderApp({ path: "/spokes" });
		expect(await screen.findByText("No spokes yet")).toBeTruthy();
	});

	it("names spokes without peers and peers without matches", async () => {
		await renderApp({
			path: "/spokes",
			client: {
				listSpokes: async () => [
					{ ...testSpoke, id: "bare", syncPeers: [] },
					{
						...testSpoke,
						syncPeers: testSpoke.syncPeers.map((entry) => ({
							...entry,
							capabilities: {},
							cursors: [],
							matchedProfiles: [],
							openConflictCount: 0,
						})),
					},
				],
			},
		});
		expect(await screen.findByText(/no bound sync peers/i)).toBeTruthy();
		expect(screen.getByText("No profile matches this peer")).toBeTruthy();
		expect(screen.getByText("Nothing synced yet")).toBeTruthy();
		expect(screen.getByText("None open")).toBeTruthy();
	});

	it("distinguishes equal peer names without assuming an extension or a browser", async () => {
		const peer = testSpoke.syncPeers[0];
		await renderApp({
			path: "/spokes",
			client: {
				listSpokes: async () => [
					{
						...testSpoke,
						syncPeers: ["11111111", "22222222"].map((id) => ({
							...peer,
							id,
							displayName: "Safari export",
							browserFamily: "unknown",
							hostProfileName: null,
						})),
					},
				],
			},
		});
		expect(
			await screen.findByRole("heading", { name: "Safari export · 11111111" }),
		).toBeTruthy();
		expect(
			screen.getByRole("heading", { name: "Safari export · 22222222" }),
		).toBeTruthy();
	});
	it("shows a failure in place and retries it", async () => {
		const listSpokes = vi
			.fn<() => Promise<(typeof testSpoke)[]>>()
			.mockRejectedValueOnce(new Error("server is down"))
			.mockResolvedValue([testSpoke]);
		await renderApp({ path: "/spokes", client: { listSpokes } });
		expect(await screen.findByText("server is down")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
		expect(await screen.findByText("MacBook Pro")).toBeTruthy();
	});

	it("lists recent activity with its context and raw record", async () => {
		const app = await renderApp({
			path: "/spokes",
			client: {
				listSpokes: async () => [testSpoke],
				listAuditEvents: async () => [
					rebuildEvent,
					{
						...rebuildEvent,
						id: "event-2",
						eventType: "vault.key_rotated",
						browserFamily: null,
						resolvedNameSnapshot: null,
						libraryName: null,
						payload: {},
					},
				],
			},
		});
		const section = within(
			await screen.findByRole("region", { name: "Recent activity" }),
		);
		expect(
			await section.findByRole("heading", { name: "Mappings rebuilt" }),
		).toBeTruthy();
		expect(
			section.getByText("Daily library, from MacBook Pro · Chrome"),
		).toBeTruthy();
		expect(section.queryByText(/"createdMappings": 3/)).toBeNull();
		const detailsToggle = section.getByText("Details").closest("details");
		if (!detailsToggle) {
			throw new Error("expected details disclosure");
		}
		detailsToggle.open = true;
		fireEvent(detailsToggle, new Event("toggle"));
		expect(await section.findByText(/"createdMappings": 3/)).toBeTruthy();
		expect(section.getByText("Vault key rotated")).toBeTruthy();
		expect(section.getAllByText("Details")).toHaveLength(1);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it.each([
		["webauthn.registered", "Passkey registered"],
		["webauthn.credential.deleted", "Passkey deleted"],
		["vault.library.created", "Vault created"],
		["vault.step_up.started", "Vault unlock started"],
		["vault.unlock.succeeded", "Vault unlocked"],
		["vault.unlock.failed", "Vault unlock failed"],
		["vault.locked", "Vault locked"],
	])("names %s", async (eventType, label) => {
		await renderApp({
			path: "/spokes",
			client: { listAuditEvents: async () => [{ ...rebuildEvent, eventType }] },
		});
		expect(await screen.findByRole("heading", { name: label })).toBeTruthy();
	});

	it.each([
		[
			"bookmark.batch.update",
			{ action: "add_tags", requestedCount: 3, affectedCount: 2 },
			"Items changed together",
			"2 items given tags",
		],
		[
			"bookmark.meta.enriched",
			{
				nodeId: "node",
				updatedPageTitle: true,
				updatedDescription: false,
				updatedCanonicalUrl: false,
				updatedFavicon: true,
			},
			"Page info fetched",
			"Updated: page title, icon",
		],
		[
			"bookmark.meta.enriched",
			{
				nodeId: "node",
				updatedPageTitle: false,
				updatedDescription: false,
				updatedCanonicalUrl: false,
				updatedFavicon: false,
			},
			"Page info fetched",
			"Nothing new was found",
		],
		[
			"bookmark.duplicates.merge",
			{ keepNodeId: "node", removedCount: 1, mergeMeta: true },
			"Duplicates merged",
			"1 copy removed, one kept with their tags and notes",
		],
		[
			"bookmark.external.import",
			{ format: "raindrop_csv", mode: "merge_import", bookmarksCreated: 7 },
			"Bookmarks imported",
			"From Raindrop CSV, 7 bookmarks added",
		],
		[
			"bookmark.external.import",
			{ format: "pocket_json" },
			"Bookmarks imported",
			"From Pocket JSON",
		],
		[
			"library.updated",
			{ libraryId: "x", kind: "vault" },
			"Library renamed",
			"A vault library",
		],
		[
			"library.deleted",
			{ libraryId: "x", kind: "vault" },
			"Library deleted",
			"A vault library",
		],
		[
			"sync.profile.deleted",
			{ profileId: "x", name: "Laptop" },
			"Sync profile deleted",
			"Laptop",
		],
	])("names and sums up %s", async (eventType, payload, label, summary) => {
		await renderApp({
			path: `/spokes?eventType=${eventType}`,
			client: {
				listAuditEvents: async () => [{ ...rebuildEvent, eventType, payload }],
			},
		});
		expect(await screen.findByRole("heading", { name: label })).toBeTruthy();
		expect(screen.getByText(summary)).toBeTruthy();
	});

	it("filters recent activity by event type through the URL", async () => {
		const listAuditEvents = vi.fn(
			async (options?: { eventType?: string; limit?: number }) =>
				options?.eventType === "sync.apply" ? [] : [rebuildEvent],
		);
		const app = await renderApp({
			path: "/spokes?eventType=sync.mapping.rebuild",
			client: { listAuditEvents },
		});
		expect(
			await screen.findByRole("heading", { name: "Mappings rebuilt" }),
		).toBeTruthy();
		expect(listAuditEvents).toHaveBeenLastCalledWith({
			limit: 30,
			eventType: "sync.mapping.rebuild",
		});
		fireEvent.change(screen.getByLabelText("Show activity"), {
			target: { value: "sync.apply" },
		});
		expect(await screen.findByText(/Nothing of this kind/)).toBeTruthy();
		expect(app.history.location.search).toBe("?eventType=sync.apply");
		fireEvent.change(screen.getByLabelText("Show activity"), {
			target: { value: "" },
		});
		await vi.waitFor(() =>
			expect(listAuditEvents).toHaveBeenLastCalledWith({ limit: 30 }),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("says when nothing has been recorded", async () => {
		await renderApp({ path: "/spokes?eventType=made-up" });
		expect(await screen.findByText(/No activity yet/)).toBeTruthy();
	});

	it("keeps spokes usable when activity fails, and retries it", async () => {
		const listAuditEvents = vi
			.fn<() => Promise<(typeof rebuildEvent)[]>>()
			.mockRejectedValueOnce(new Error("audit is down"))
			.mockResolvedValue([rebuildEvent]);
		await renderApp({
			path: "/spokes",
			client: { listSpokes: async () => [testSpoke], listAuditEvents },
		});
		expect(await screen.findByText("audit is down")).toBeTruthy();
		expect(screen.getByText("MacBook Pro")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
		expect(
			await screen.findByRole("heading", { name: "Mappings rebuilt" }),
		).toBeTruthy();
	});
});
