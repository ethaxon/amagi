// @vitest-environment happy-dom

import { fireEvent, screen, within } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
	AppCoreSimulateSyncProfileView,
	AppCoreSyncPreviewHistoryItemView,
	SyncPeerWithSpokeView,
	SyncProfileDetailView,
} from "../api-client";
import { ClientLocale } from "../i18n/locale";
import type {
	LocalBookmarkSyncClient,
	ScheduledSyncState,
	SyncMergePlanResponse,
	SyncPeerBindingView,
} from "../sync";
import { renderApp, testLibrary, testSpoke } from "../testing/app.fixture";

const { toastMock } = vi.hoisted(() => ({
	toastMock: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("solid-sonner", () => ({
	toast: toastMock,
	Toaster: () => null,
}));

afterEach(() => {
	vi.clearAllMocks();
});

const profile: SyncProfileDetailView = {
	id: "profile-1",
	name: "Desktop browsers",
	mode: "manual",
	scheduleIntervalMinutes: null,
	defaultDirection: "bidirectional",
	conflictPolicy: "manual",
	enabled: true,
	rules: [],
	targets: [],
};

const binding: SyncPeerBindingView = {
	id: "binding-1",
	peerId: "client-1",
	libraryId: "library",
	profileId: null,
	remoteSubtreeRootId: "root",
	localAnchorExternalId: "1",
	localAnchorTitle: "Bookmarks bar",
	direction: "bidirectional",
	enabled: true,
	baseClock: 0,
	lastSyncedAt: null,
};

const readyPlan: SyncMergePlanResponse = {
	planId: "plan-1",
	bindingId: "binding-1",
	libraryId: "library",
	profileId: "profile-1",
	direction: "bidirectional",
	status: "ready",
	baseClock: 0,
	remoteClock: 1,
	isInitialReconcile: false,
	expiresAt: "2026-12-01T15:00:00Z",
	summary: {
		autoResolvedCount: 0,
		suggestedCount: 0,
		hardConflictCount: 0,
		resolvedConflictCount: 0,
		serverCreates: 0,
		serverUpdates: 0,
		serverMoves: 0,
		serverDeletes: 0,
		localCreates: 1,
		localUpdates: 0,
		localMoves: 0,
		localDeletes: 0,
	},
	wrapperRootSuggestion: null,
	items: [],
};

/** A browser with one linked folder and nothing to decide. */
function localBookmarkSync(
	overrides: Partial<LocalBookmarkSyncClient> = {},
): LocalBookmarkSyncClient {
	return {
		readStatus: async () => ({
			status: "idle",
			message: "local bookmark sync is idle",
		}),
		listBookmarkAnchors: async () => [
			{
				id: "1",
				parentId: null,
				title: "Bookmarks bar",
				rootKind: "toolbar",

				canReadChildren: true,
				canWriteChildren: true,
				canWriteDescendants: true,
			},
		],
		listBindings: async () => [binding],
		upsertBinding: async () => binding,
		deleteBinding: async ({ bindingId }) => ({ deleted: true, id: bindingId }),
		preview: async () => readyPlan,
		resolve: async () => readyPlan,
		applyAndAck: async () => ({
			planId: "plan-1",
			bindingId: "binding-1",
			baseClock: 2,
			localAnchorExternalId: "1",
			localChanges: 1,
		}),
		...overrides,
	};
}

async function clickEnabled(container: HTMLElement, name: string) {
	const button = await within(container).findByRole<HTMLButtonElement>(
		"button",
		{ name },
	);
	await vi.waitFor(() => expect(button.disabled).toBe(false));
	fireEvent.click(button);
}

describe("Sync route", () => {
	it("explains rule order instead of warning that rules are not enforced", async () => {
		const app = await renderApp({
			path: "/sync",
			client: { listSyncProfiles: async () => [profile] },
		});
		expect(
			await screen.findByText(/The last rule that matches decides/),
		).toBeTruthy();
		expect(screen.getByText(/Vault libraries are always/)).toBeTruthy();
		expect(screen.queryByText(/not enforced/)).toBeNull();
		expect(app.solidDiagnostics()).toEqual([]);
	});
});

function historyItem(
	overrides: Partial<AppCoreSyncPreviewHistoryItemView> = {},
): AppCoreSyncPreviewHistoryItemView {
	return {
		id: "preview-1",
		peerId: "client-1",
		browserFamily: "chrome",
		resolvedNameSnapshot: "MacBook Pro",
		libraryId: "library",
		libraryName: "Daily library",
		baseClock: 10,
		toClock: 12,
		status: "applied",
		summary: { serverToLocal: 2, localToServerAccepted: 1, conflicts: 0 },
		expiresAt: "2026-12-01T00:20:00Z",
		createdAt: "2026-12-01T00:10:00Z",
		appliedAt: "2026-12-01T00:10:15Z",
		...overrides,
	};
}

describe("Recent previews", () => {
	it("lists when, where, which library, the outcome, and the counts", async () => {
		const listSyncPreviews = vi.fn(async () => [
			historyItem(),
			historyItem({
				id: "preview-2",
				browserFamily: "firefox",
				status: "conflicted",
				summary: { serverToLocal: 5, localToServerAccepted: 6, conflicts: 3 },
			}),
			historyItem({ id: "preview-3", status: "pending" }),
			historyItem({ id: "preview-4", status: "expired" }),
		]);
		const app = await renderApp({
			path: "/sync",
			client: { listSyncPreviews },
		});
		const section = await screen.findByRole("region", {
			name: "Recent previews",
		});
		const entries = await within(section).findAllByRole("listitem");
		expect(listSyncPreviews).toHaveBeenCalledWith({ limit: 15 });
		expect(entries.map((entry) => entry.querySelectorAll("dd").length)).toEqual(
			[3, 3, 3, 3],
		);
		expect(entries[0].textContent).toContain("Daily library");
		expect(entries[0].textContent).toContain("MacBook Pro · Chrome");
		expect(entries[0].querySelector("time")?.dateTime).toBe(
			"2026-12-01T00:10:00Z",
		);
		expect(
			["Applied", "Conflicted", "Pending", "Expired"].map((label, index) =>
				within(entries[index]).queryByText(label),
			),
		).not.toContain(null);
		const counts = [...entries[1].querySelectorAll("dd")];
		expect(counts.map((count) => count.textContent)).toEqual(["5", "6", "3"]);
		expect(
			counts.every((count) => count.classList.contains("tabular-nums")),
		).toBe(true);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("shows loading, then the empty state", async () => {
		let finish: (previews: AppCoreSyncPreviewHistoryItemView[]) => void =
			() => {};
		await renderApp({
			path: "/sync",
			client: {
				listSyncPreviews: () =>
					new Promise((resolve) => {
						finish = resolve;
					}),
			},
		});
		expect(await screen.findByText("Loading recent previews…")).toBeTruthy();
		finish([]);
		expect(await screen.findByText(/No previews yet/)).toBeTruthy();
	});

	it("keeps the rest of the page when the history fails, and retries", async () => {
		const listSyncPreviews = vi
			.fn<() => Promise<AppCoreSyncPreviewHistoryItemView[]>>()
			.mockRejectedValueOnce(new Error("history is down"))
			.mockResolvedValue([historyItem()]);
		await renderApp({
			path: "/sync",
			client: { listSyncPreviews, listSyncProfiles: async () => [profile] },
		});
		const section = await screen.findByRole("region", {
			name: "Recent previews",
		});
		expect(await within(section).findByText("history is down")).toBeTruthy();
		expect(await screen.findByRole("heading", { name: "Rules" })).toBeTruthy();
		fireEvent.click(within(section).getByRole("button", { name: "Retry" }));
		expect(await within(section).findByText("Applied")).toBeTruthy();
	});

	it("reloads after a preview, a decision, and an apply", async () => {
		const listSyncPreviews = vi.fn(async () => [historyItem()]);
		await renderApp({
			path: "/sync",
			client: { listSyncPreviews },
			localBookmarkSync: localBookmarkSync({
				preview: async () => ({
					...readyPlan,
					wrapperRootSuggestion: {
						suggestionId: "wrapper-1",
						wrapperExternalId: "10",
						wrapperTitle: "Old bar",
						innerExternalId: "11",
						coveredNodeCount: 3,
						coverageRatio: 1,
						resolution: "pending",
					},
				}),
			}),
		});
		const panel = await screen.findByRole("region", { name: "Folder sync" });
		await screen.findByText("Applied");
		const loaded = listSyncPreviews.mock.calls.length;
		const reloadedTimes = (times: number) =>
			vi.waitFor(() =>
				expect(listSyncPreviews).toHaveBeenCalledTimes(loaded + times),
			);
		await clickEnabled(panel, "Preview merge");
		await reloadedTimes(1);
		await clickEnabled(panel, "Add the new folder to the cloud");
		await reloadedTimes(2);
		await clickEnabled(panel, "Apply merge");
		await clickEnabled(await screen.findByRole("dialog"), "Apply merge");
		await reloadedTimes(3);
	});
});

describe("Rebuild mappings", () => {
	const rebuildResult = {
		dryRun: true,
		libraryId: "library",
		libraryName: "Daily library",
		currentClock: 14,
		summary: {
			preservedMappings: 15,
			createdMappings: 13,
			prunedMappings: 11,
			unmatchedServerNodes: 12,
			unmatchedLocalNodes: 10,
		},
	};

	it("checks first, rebuilds after a confirmation, and drops the plan on screen", async () => {
		const rebuildPeerMappings = vi.fn(
			async (options?: { dryRun?: boolean }) => ({
				...rebuildResult,
				dryRun: options?.dryRun ?? false,
			}),
		);
		const listSyncPreviews = vi.fn(async () => []);
		const app = await renderApp({
			path: "/sync",
			client: { listSyncPreviews },
			localBookmarkSync: localBookmarkSync({ rebuildPeerMappings }),
		});
		const panel = await screen.findByRole("region", { name: "Folder sync" });
		await clickEnabled(panel, "Preview merge");
		await within(panel).findByRole("region", { name: "Merge preview" });
		await clickEnabled(panel, "Rebuild mappings");

		const changes = await screen.findByRole("region", {
			name: "Expected changes",
		});
		expect(rebuildPeerMappings.mock.calls).toEqual([[{ dryRun: true }]]);
		for (const row of [
			"Links kept15",
			"Links added13",
			"Stale links removed11",
			"Unmatched in the library12",
			"Unmatched in this browser10",
		]) {
			expect(changes.textContent).toContain(row);
		}
		expect(toastMock.success).not.toHaveBeenCalled();
		expect(
			within(panel).getByRole("region", { name: "Merge preview" }),
		).toBeTruthy();

		const loaded = listSyncPreviews.mock.calls.length;
		await clickEnabled(screen.getByRole("dialog"), "Rebuild mappings");
		await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(rebuildPeerMappings.mock.calls).toEqual([
			[{ dryRun: true }],
			[{ dryRun: false }],
		]);
		expect(toastMock.success).toHaveBeenCalledOnce();
		await vi.waitFor(() =>
			expect(
				within(panel).queryByRole("region", { name: "Merge preview" }),
			).toBeNull(),
		);
		await vi.waitFor(() =>
			expect(listSyncPreviews.mock.calls.length).toBeGreaterThan(loaded),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("keeps a failed check in the dialog and checks again", async () => {
		const rebuildPeerMappings = vi
			.fn<() => Promise<typeof rebuildResult>>()
			.mockRejectedValueOnce(new Error("profile_disabled"))
			.mockResolvedValue(rebuildResult);
		await renderApp({
			path: "/sync",
			localBookmarkSync: localBookmarkSync({ rebuildPeerMappings }),
		});
		await clickEnabled(
			await screen.findByRole("region", { name: "Folder sync" }),
			"Rebuild mappings",
		);
		expect(await screen.findByText("profile_disabled")).toBeTruthy();
		await clickEnabled(screen.getByRole("dialog"), "Check again");
		expect(
			await screen.findByRole("region", { name: "Expected changes" }),
		).toBeTruthy();
		expect(screen.queryByText("profile_disabled")).toBeNull();
	});

	it("is not offered by a host that cannot rebuild", async () => {
		await renderApp({ path: "/sync", localBookmarkSync: localBookmarkSync() });
		await screen.findByRole("region", { name: "Folder sync" });
		expect(
			screen.queryByRole("button", { name: "Rebuild mappings" }),
		).toBeNull();
	});
});

describe("Deleting a sync profile", () => {
	const laptop = { ...profile, id: "profile-2", name: "Laptop" };

	it("keeps the only enabled manual profile", async () => {
		await renderApp({
			path: "/sync",
			client: {
				listSyncProfiles: async () => [profile, { ...laptop, enabled: false }],
			},
		});
		const remove = await screen.findByRole<HTMLButtonElement>("button", {
			name: "Delete profile",
		});
		expect(remove.disabled).toBe(true);
		expect(screen.getByText(/your only enabled manual profile/)).toBeTruthy();
	});

	it("deletes after confirming and shows another profile", async () => {
		const deleteSyncProfile = vi.fn(async (id: string) => ({
			deleted: true,
			id,
		}));
		const app = await renderApp({
			path: "/sync/profile-2",
			client: {
				listSyncProfiles: async () => [profile, laptop],
				deleteSyncProfile,
			},
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Delete profile" }),
		);
		const dialog = await screen.findByRole("dialog");
		expect(within(dialog).getByText("Delete “Laptop”?")).toBeTruthy();
		expect(deleteSyncProfile).not.toHaveBeenCalled();
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Delete profile" }),
		);
		await vi.waitFor(() =>
			expect(app.history.location.pathname).toBe("/sync/profile-1"),
		);
		expect(deleteSyncProfile).toHaveBeenCalledWith("profile-2");
		expect(screen.queryByRole("link", { name: "Laptop" })).toBeNull();
		expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe(
			"Desktop browsers",
		);
		expect(toastMock.success).toHaveBeenCalledWith(
			"Deleted sync profile Laptop.",
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("explains last_enabled_manual_profile in the dialog", async () => {
		await renderApp({
			path: "/sync",
			client: {
				listSyncProfiles: async () => [profile, laptop],
				deleteSyncProfile: async () => {
					throw Object.assign(new Error("conflict"), {
						code: "last_enabled_manual_profile",
					});
				},
			},
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Delete profile" }),
		);
		const dialog = await screen.findByRole("dialog");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Delete profile" }),
		);
		expect(
			await within(dialog).findByText(/your only enabled manual profile/),
		).toBeTruthy();
	});
});

describe("Scheduled profiles", () => {
	const other = { ...profile, id: "profile-2", name: "Laptop" };
	const scheduled: SyncProfileDetailView = {
		...other,
		mode: "scheduled",
		scheduleIntervalMinutes: 45,
	};
	const input = (element: HTMLElement, value: string) =>
		fireEvent.input(element, { target: { value } });

	it("creates one with a default interval and refuses one out of range", async () => {
		const createSyncProfile = vi.fn(async () => scheduled);
		const app = await renderApp({
			path: "/sync",
			client: { listSyncProfiles: async () => [profile], createSyncProfile },
		});
		await screen.findByRole("heading", { name: "Rules" });
		fireEvent.click(screen.getByRole("link", { name: "New profile" }));
		const create = await screen.findByRole<HTMLButtonElement>("button", {
			name: "Create profile",
		});
		expect(app.history.location.pathname).toBe("/sync/new");
		input(screen.getByLabelText("Name"), "Laptop");
		expect(screen.queryByLabelText(/Schedule interval/)).toBeNull();
		fireEvent.click(screen.getByRole("radio", { name: "Scheduled" }));
		const interval = await screen.findByLabelText<HTMLInputElement>(
			"Schedule interval (minutes)",
		);
		expect(interval.value).toBe("30");
		for (const value of ["4", "1441", "7.5", ""]) {
			input(interval, value);
			await vi.waitFor(() => expect(create.disabled).toBe(true));
			input(interval, "5");
			await vi.waitFor(() => expect(create.disabled).toBe(false));
		}
		fireEvent.click(create);
		await vi.waitFor(() =>
			expect(createSyncProfile).toHaveBeenCalledWith({
				name: "Laptop",
				mode: "scheduled",
				scheduleIntervalMinutes: 5,
				defaultDirection: "bidirectional",
				conflictPolicy: "manual",
			}),
		);
		expect(await screen.findByText("Scheduled, every 45 min")).toBeTruthy();
		expect(app.history.location.pathname).toBe("/sync/profile-2");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("switches between manual and scheduled", async () => {
		const updateSyncProfile = vi.fn(
			async (options: { input: object }): Promise<typeof other> => ({
				...other,
				...options.input,
			}),
		);
		const app = await renderApp({
			path: "/sync/profile-2",
			client: {
				listSyncProfiles: async () => [profile, other],
				updateSyncProfile,
			},
		});
		fireEvent.click(await screen.findByRole("radio", { name: "Scheduled" }));
		const interval = await screen.findByLabelText(
			"Schedule interval (minutes)",
		);
		input(interval, "3");
		expect(
			await screen.findByText("Enter 5 to 1440 whole minutes."),
		).toBeTruthy();
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "Save profile" })
				.disabled,
		).toBe(true);
		input(interval, "120");
		await vi.waitFor(() =>
			expect(screen.queryByText("Enter 5 to 1440 whole minutes.")).toBeNull(),
		);
		fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
		expect(await screen.findByText("Scheduled, every 120 min")).toBeTruthy();
		expect(screen.getByText("120 min")).toBeTruthy();
		expect(updateSyncProfile).toHaveBeenLastCalledWith({
			profileId: "profile-2",
			input: {
				name: "Laptop",
				enabled: true,
				mode: "scheduled",
				scheduleIntervalMinutes: 120,
				defaultDirection: "bidirectional",
				conflictPolicy: "manual",
			},
		});

		fireEvent.click(screen.getByRole("radio", { name: "Manual" }));
		const save = await screen.findByRole<HTMLButtonElement>("button", {
			name: "Save profile",
		});
		await vi.waitFor(() => expect(save.disabled).toBe(false));
		fireEvent.click(save);
		await vi.waitFor(() =>
			expect(updateSyncProfile).toHaveBeenLastCalledWith({
				profileId: "profile-2",
				input: expect.objectContaining({
					mode: "manual",
					scheduleIntervalMinutes: null,
				}),
			}),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("keeps the only enabled manual profile manual", async () => {
		await renderApp({
			path: "/sync/profile-1",
			client: { listSyncProfiles: async () => [profile, scheduled] },
		});
		expect(
			(
				await screen.findByRole<HTMLInputElement>("radio", {
					name: "Scheduled",
				})
			).disabled,
		).toBe(true);
		expect(screen.getByText(/so it cannot become scheduled/)).toBeTruthy();
	});

	it("explains last_enabled_manual_profile when the server refuses the switch", async () => {
		await renderApp({
			path: "/sync/profile-2",
			client: {
				listSyncProfiles: async () => [profile, other],
				updateSyncProfile: async () => {
					throw Object.assign(new Error("conflict"), {
						code: "last_enabled_manual_profile",
					});
				},
			},
		});
		fireEvent.click(await screen.findByRole("radio", { name: "Scheduled" }));
		fireEvent.click(
			await screen.findByRole("button", { name: "Save profile" }),
		);
		await vi.waitFor(() =>
			expect(toastMock.error).toHaveBeenCalledWith(
				"The change was not saved",
				expect.objectContaining({
					description: expect.stringContaining("at least one enabled manual"),
				}),
			),
		);
	});
});

describe("Projection simulator", () => {
	const ruled: SyncProfileDetailView = {
		...profile,
		rules: [
			{
				id: "rule-1",
				ruleOrder: 100,
				action: "readonly",
				matcherType: "folder_path",
				matcherValue: "Work",
				options: {},
			},
			{
				id: "rule-2",
				ruleOrder: 200,
				action: "exclude",
				matcherType: "tag",
				matcherValue: "private",
				options: {},
			},
		],
	};
	const peer: SyncPeerWithSpokeView = {
		...testSpoke.syncPeers[0],
		spokeName: "MacBook Pro",
		spokeType: "desktop",
		platform: "macos",
		trustLevel: "standard",
	};
	const simulation: AppCoreSimulateSyncProfileView = {
		profileId: "profile-1",
		profileName: "Desktop browsers",
		defaultDirection: "bidirectional",
		libraryId: "library",
		libraryName: "Daily library",
		libraryKind: "normal",
		libraryProjection: "include",
		vaultExcluded: false,
		targetMatch: null,
		summary: {
			totalNodes: 24,
			includedCount: 11,
			readonlyCount: 7,
			excludedCount: 6,
		},
		nodes: [
			{
				nodeId: "work",
				parentId: "root",
				nodeType: "folder",
				title: "Work",
				url: null,
				path: ["Work"],
				tags: [],
				projection: "readonly",
				matchedRuleId: "rule-1",
				matchedBy: "folder_path",
			},
			// A sibling may come before the children of the folder above it.
			{
				nodeId: "news",
				parentId: "root",
				nodeType: "bookmark",
				title: "News",
				url: "https://news.example/",
				path: [],
				tags: [],
				projection: "include",
				matchedRuleId: null,
				matchedBy: "default",
			},
			{
				nodeId: "secret",
				parentId: "work",
				nodeType: "bookmark",
				title: "Payroll",
				url: "https://pay.example/",
				path: ["Work"],
				tags: ["private"],
				projection: "exclude",
				matchedRuleId: "rule-2",
				matchedBy: "tag",
			},
		],
	};
	const vault = {
		...testLibrary,
		id: "vault",
		kind: "vault" as const,
		name: "Secrets",
		unlocked: false as const,
		unlockSessionId: null,
		expiresAt: null,
		authMethod: null,
	};

	async function simulate() {
		const button = await screen.findByRole<HTMLButtonElement>("button", {
			name: "Simulate",
		});
		await vi.waitFor(() => expect(button.disabled).toBe(false));
		fireEvent.click(button);
	}

	it("shows counts, the target match, and which rule decided each nested item", async () => {
		const simulateSyncProfile = vi.fn(async () => ({
			...simulation,
			targetMatch: {
				peerId: "client-1",
				matched: true,
				score: 20,
				isSelectedProfile: true,
			},
		}));
		const app = await renderApp({
			path: "/sync",
			client: {
				listSyncProfiles: async () => [ruled],
				listSyncPeers: async () => [peer],
				simulateSyncProfile,
			},
		});
		const picker = await screen.findByLabelText<HTMLSelectElement>(
			"Sync peer (optional)",
		);
		await within(picker).findByText("Work bookmarks");
		fireEvent.change(picker, { target: { value: "client-1" } });
		await simulate();

		const result = await screen.findByRole("region", {
			name: "Simulation result",
		});
		expect(simulateSyncProfile).toHaveBeenCalledWith("profile-1", {
			libraryId: "library",
			peerId: "client-1",
		});
		expect(
			[...result.querySelectorAll("dl > div")].map(
				(entry) => entry.textContent,
			),
		).toEqual(["Included11", "Readonly7", "Excluded6"]);
		expect(
			within(result).getByText("This peer uses this profile (score 20)"),
		).toBeTruthy();

		const list = within(result).getByRole("list", { name: "Simulated items" });
		const [work, news] = [...list.children] as HTMLElement[];
		const secret = within(work).getByRole("listitem");
		expect(list.children).toHaveLength(2);
		expect(work.firstElementChild?.textContent).toContain(
			"Rule 100: read only folder path “Work”",
		);
		expect(
			work.firstElementChild?.querySelector("[data-projection=readonly]")
				?.textContent,
		).toBe("Readonly");
		expect(secret.textContent).toContain("Payroll");
		expect(secret.textContent).toContain("Rule 200: exclude tag “private”");
		expect(within(secret).getByText("Exclude")).toBeTruthy();
		expect(news.textContent).toContain("No rule matches");
		expect(within(news).getByText("Include")).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it.each([
		[true, "Matches this peer (score 10), but another profile is selected"],
		[false, "Does not match this peer"],
	])("names a target match of %s", async (matched, text) => {
		await renderApp({
			path: "/sync",
			client: {
				listSyncProfiles: async () => [ruled],
				simulateSyncProfile: async () => ({
					...simulation,
					targetMatch: {
						peerId: "client-1",
						matched,
						score: matched ? 10 : 0,
						isSelectedProfile: false,
					},
				}),
			},
		});
		await simulate();
		expect(await screen.findByText(text)).toBeTruthy();
	});

	it("explains that a vault never syncs, and asks without a peer", async () => {
		const simulateSyncProfile = vi.fn(async () => ({
			...simulation,
			libraryId: "vault",
			libraryName: "Secrets",
			libraryKind: "vault",
			libraryProjection: "excluded" as const,
			vaultExcluded: true,
			summary: {
				totalNodes: 0,
				includedCount: 0,
				readonlyCount: 0,
				excludedCount: 0,
			},
			nodes: [],
		}));
		const app = await renderApp({
			path: "/sync",
			client: {
				listSyncProfiles: async () => [ruled],
				listVaultLibraries: async () => [vault],
				simulateSyncProfile,
			},
		});
		const picker = await screen.findByLabelText<HTMLSelectElement>(
			"Library to simulate",
		);
		await within(picker).findByText("Secrets (vault)");
		fireEvent.change(picker, { target: { value: "vault" } });
		await vi.waitFor(() => expect(picker.value).toBe("vault"));
		await simulate();
		expect(await screen.findByText("Vaults never sync")).toBeTruthy();
		expect(simulateSyncProfile).toHaveBeenCalledWith("profile-1", {
			libraryId: "vault",
		});
		expect(screen.queryByRole("list", { name: "Simulated items" })).toBeNull();
		expect(screen.queryByText("Readonly")).toBeNull();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("keeps a failure in place and marks a result the rules have outgrown", async () => {
		const simulateSyncProfile = vi
			.fn<() => Promise<AppCoreSimulateSyncProfileView>>()
			.mockRejectedValueOnce(new Error("library_not_found"))
			.mockResolvedValue(simulation);
		const app = await renderApp({
			path: "/sync",
			client: {
				listSyncProfiles: async () => [ruled],
				simulateSyncProfile,
				deleteSyncProfileRule: async () => ({
					...ruled,
					rules: ruled.rules.slice(0, 1),
				}),
			},
		});
		await simulate();
		expect(await screen.findByText("library_not_found")).toBeTruthy();
		await simulate();
		await screen.findByRole("region", { name: "Simulation result" });
		expect(screen.queryByText("library_not_found")).toBeNull();
		expect(screen.queryByText(/changed after this simulation/)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Delete rule 200" }));
		fireEvent.click(await screen.findByRole("button", { name: "Delete rule" }));
		expect(
			await screen.findByText(/changed after this simulation/),
		).toBeTruthy();
		// The rule that decided is still named, as it was when it ran.
		expect(screen.getByText("Rule 200: exclude tag “private”")).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});
});

describe("Scheduled sync", () => {
	const idle: ScheduledSyncState = {
		enabled: false,
		intervalMinutes: 30,
		lastScanAt: null,
		plannedChanges: 0,
		openConflicts: 0,
		status: "idle",
		lastError: null,
	};

	function scanClient(initial: ScheduledSyncState = idle) {
		let status = initial;
		return {
			readStatus: vi.fn(async () => status),
			scanNow: vi.fn(async () => {
				status = {
					...status,
					lastScanAt: "2026-12-01T00:10:00Z",
					plannedChanges: 3,
					openConflicts: 1,
					status: "ok",
				};
				return status;
			}),
			updateSchedule: vi.fn(
				async (schedule: { enabled: boolean; intervalMinutes: number }) => {
					status = { ...status, ...schedule };
					return status;
				},
			),
		};
	}

	it("is absent on a host without a background, as on Dashboard Web", async () => {
		await renderApp({
			path: "/sync",
			client: { listSyncProfiles: async () => [profile] },
		});
		await screen.findByRole("heading", { name: "Rules" });
		expect(screen.queryByRole("region", { name: "Scheduled sync" })).toBeNull();
	});

	it("schedules, changes the interval, and scans now", async () => {
		const scheduledSync = scanClient();
		const app = await renderApp({ path: "/sync", scheduledSync });
		const strip = await screen.findByRole("region", {
			name: "Scheduled sync",
		});
		expect(await within(strip).findByText("Not scanned yet")).toBeTruthy();
		const toggle = within(strip).getByLabelText<HTMLInputElement>(
			"Scan in the background",
		);
		const interval =
			within(strip).getByLabelText<HTMLInputElement>("Every (minutes)");
		await vi.waitFor(() => expect(toggle.disabled).toBe(false));
		fireEvent.click(toggle);
		await vi.waitFor(() => expect(toggle.checked).toBe(true));
		expect(scheduledSync.updateSchedule).toHaveBeenLastCalledWith({
			enabled: true,
			intervalMinutes: 30,
		});

		await vi.waitFor(() => expect(interval.disabled).toBe(false));
		fireEvent.input(interval, { target: { value: "2000" } });
		const save = await within(strip).findByRole<HTMLButtonElement>("button", {
			name: "Save",
		});
		expect(save.disabled).toBe(true);
		fireEvent.input(interval, { target: { value: "15" } });
		await vi.waitFor(() => expect(save.disabled).toBe(false));
		fireEvent.click(save);
		await vi.waitFor(() =>
			expect(scheduledSync.updateSchedule).toHaveBeenLastCalledWith({
				enabled: true,
				intervalMinutes: 15,
			}),
		);

		const scan = within(strip).getByRole<HTMLButtonElement>("button", {
			name: "Scan now",
		});
		await vi.waitFor(() => expect(scan.disabled).toBe(false));
		fireEvent.click(scan);
		expect(
			await within(strip).findByText("3 planned changes, 1 open conflict"),
		).toBeTruthy();
		expect(strip.querySelector("time")?.dateTime).toBe("2026-12-01T00:10:00Z");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it.each([
		{ status: "sign_in_required", label: "登录后即可检查变更。" },
		{ status: "preset_required", label: "请先保存同步预设。" },
	] as const)("localizes $status from the saved scan state", async ({
		status,
		label,
	}) => {
		await renderApp({
			path: "/sync",
			scheduledSync: scanClient({ ...idle, status }),
			preferences: { locale: ClientLocale.ZhCn },
		});
		expect(await screen.findByText(label)).toBeTruthy();
	});

	it("shows a failed scan and a background that does not answer", async () => {
		const failed = scanClient({
			...idle,
			status: "error",
			lastError: "server is down",
		});
		failed.scanNow.mockRejectedValue(new Error("no background"));
		await renderApp({ path: "/sync", scheduledSync: failed });
		expect(
			await screen.findByText("The scan failed: server is down"),
		).toBeTruthy();
		const scan = screen.getByRole<HTMLButtonElement>("button", {
			name: "Scan now",
		});
		await vi.waitFor(() => expect(scan.disabled).toBe(false));
		fireEvent.click(scan);
		expect(await screen.findByText("no background")).toBeTruthy();
	});

	it("saves the reviewed scope as a preset and previews it manually", async () => {
		const scheduledSync = scanClient();
		await renderApp({
			path: "/sync",
			scheduledSync,
			localBookmarkSync: localBookmarkSync(),
		});
		const panel = await screen.findByRole("region", { name: "Folder sync" });
		await screen.findByText("Not scanned yet");
		await clickEnabled(panel, "Preview merge");
		await clickEnabled(panel, "Save as scheduled preset");
		await vi.waitFor(() =>
			expect(scheduledSync.updateSchedule).toHaveBeenCalledWith(
				expect.objectContaining({
					autoApply: false,
					preset: expect.objectContaining({
						binding: expect.objectContaining({
							id: binding.id,
							profileId: readyPlan.profileId,
						}),
						directionOverride: readyPlan.direction,
					}),
				}),
			),
		);
		await clickEnabled(panel, "Preview saved preset");
	});
});
