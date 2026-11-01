// @vitest-environment happy-dom

import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@solidjs/testing-library";
import { flush } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createI18n, loadMessageCatalog } from "../i18n";
import { ClientLocale } from "../i18n/locale";
import {
	evidenceLabel,
	syncErrorLabel,
} from "../routes/_app/-sync/merge-plan-labels";
import {
	adjacentConflict,
	bulkActionCount,
	isChangedField,
	mergePlanRows,
	searchMergePlanRows,
} from "../routes/_app/-sync/merge-plan-model";
import { createMemoryStorageArea, type StorageArea } from "../storage";
import type {
	BookmarkAnchor,
	LocalBookmarkSyncClient,
	LocalMergePlan,
	LocalMergePlanItem,
	SyncPeerBindingView,
} from "../sync";
import { leftIn, renderApp, testLibrary } from "../testing/app.fixture";

const { toastMock } = vi.hoisted(() => ({
	toastMock: { success: vi.fn(), error: vi.fn() },
}));

beforeAll(async () => {
	await loadMessageCatalog(ClientLocale.ZhCn);
});

vi.mock("solid-sonner", () => ({
	toast: toastMock,
	Toaster: () => null,
}));

afterEach(() => {
	vi.clearAllMocks();
});

function target(
	overrides: Partial<BookmarkAnchor> & { id: string },
): BookmarkAnchor {
	return {
		parentId: "0",
		title: overrides.id,
		rootKind: "folder",

		canReadChildren: true,
		canWriteChildren: true,
		canWriteDescendants: true,
		...overrides,
	};
}

const anchors = [
	target({
		id: "0",
		parentId: null,
		title: "",
		rootKind: "root",

		canWriteChildren: false,
		canWriteDescendants: true,
		preferred: true,
	}),
	target({
		id: "1",
		title: "Bookmarks bar",
		rootKind: "toolbar",
	}),
	target({
		id: "201",
		parentId: "1",
		title: "Old bar",
	}),
];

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

function item(
	overrides: Partial<LocalMergePlanItem> & { itemId: string },
): LocalMergePlanItem {
	return {
		tier: "auto_resolved",
		action: "unchanged",
		conflictKind: null,
		nodeType: "bookmark",
		serverNodeId: null,
		clientExternalId: null,
		mergedParentItemId: null,
		mergedTitle: overrides.itemId,
		mergedUrl: `https://${overrides.itemId}.example/`,
		confidence: 1,
		matchReason: null,
		evidence: [],
		baseState: null,
		localState: null,
		remoteState: null,
		resolution: null,
		allowedResolutions: [],
		...overrides,
	};
}

function planOf(
	items: LocalMergePlanItem[],
	overrides: Partial<LocalMergePlan> = {},
): LocalMergePlan {
	const conflicts = items.filter((entry) => entry.tier === "hard_conflict");
	const resolvedConflictCount = conflicts.filter(
		(entry) => entry.resolution !== null,
	).length;
	return {
		planId: "plan-1",
		bindingId: "binding-1",
		libraryId: "library",
		profileId: "profile-1",
		direction: "bidirectional",
		status: resolvedConflictCount === conflicts.length ? "ready" : "draft",
		baseClock: 40,
		remoteClock: 42,
		isInitialReconcile: false,
		expiresAt: "2999-12-01T15:00:00Z",
		summary: {
			autoResolvedCount: items.filter((entry) => entry.tier === "auto_resolved")
				.length,
			suggestedCount: items.filter((entry) => entry.tier === "suggested")
				.length,
			hardConflictCount: conflicts.length,
			resolvedConflictCount,
			serverCreates: 1,
			serverUpdates: 0,
			serverMoves: 2,
			serverDeletes: 0,
			localCreates: 0,
			localUpdates: 3,
			localMoves: 0,
			localDeletes: 0,
		},
		wrapperRootSuggestion: null,
		items,
		...overrides,
	};
}

function syncClient(plan: LocalMergePlan = planOf([])) {
	return {
		listBookmarkAnchors: vi.fn<LocalBookmarkSyncClient["listBookmarkAnchors"]>(
			async () => anchors,
		),
		listBindings: vi.fn<LocalBookmarkSyncClient["listBindings"]>(async () => [
			binding,
		]),
		upsertBinding: vi.fn<LocalBookmarkSyncClient["upsertBinding"]>(
			async (input) => ({
				...binding,
				...input,
				profileId: input.profileId ?? null,
				remoteSubtreeRootId: input.remoteSubtreeRootId ?? "root",
				direction: input.direction ?? "bidirectional",
				enabled: input.enabled ?? true,
			}),
		),
		deleteBinding: vi.fn<LocalBookmarkSyncClient["deleteBinding"]>(
			async () => ({
				deleted: true,
				id: "binding-1",
			}),
		),
		preview: vi.fn<LocalBookmarkSyncClient["preview"]>(async () => plan),
		resolve: vi.fn<LocalBookmarkSyncClient["resolve"]>(async () => plan),
		applyAndAck: vi.fn<LocalBookmarkSyncClient["applyAndAck"]>(async () => ({
			planId: "plan-1",
			bindingId: "binding-1",
			baseClock: 45,
			localAnchorExternalId: "1",
			localChanges: 3,
		})),
	};
}

async function open(
	client: LocalBookmarkSyncClient,
	options: Partial<Parameters<typeof renderApp>[0]> = {},
) {
	const app = await renderApp({
		path: "/sync",
		localBookmarkSync: client,
		...options,
	});
	const panel = await screen.findByRole("region", { name: "Folder sync" });
	return { app, panel };
}

async function openPreview(
	client: LocalBookmarkSyncClient,
	options?: Parameters<typeof open>[1],
) {
	const opened = await open(client, options);
	const button = await enabledButton(opened.panel, "Preview merge");
	fireEvent.click(button);
	const preview = await within(opened.panel).findByRole("region", {
		name: "Merge preview",
	});
	return { ...opened, preview };
}

async function enabledButton(container: HTMLElement, name: string) {
	const button = await within(container).findByRole<HTMLButtonElement>(
		"button",
		{ name },
	);
	await waitFor(() => expect(button.disabled).toBe(false));
	return button;
}

describe("Peer binding bar", () => {
	it("is absent where the host cannot reach a browser, as on Dashboard Web", async () => {
		await renderApp({ path: "/sync" });
		await screen.findByRole("region", { name: "Recent previews" });
		expect(screen.queryByRole("region", { name: "Folder sync" })).toBeNull();
	});

	it("localizes empty folder names and paths without sending display text in a binding", async () => {
		const client = syncClient();
		client.listBindings.mockResolvedValue([]);
		client.listBookmarkAnchors.mockResolvedValue([
			...anchors,
			target({ id: "empty", parentId: "201", title: "" }),
		]);
		const app = await renderApp({
			path: "/sync",
			localBookmarkSync: client,
			preferences: { locale: ClientLocale.ZhCn },
		});
		const select = await screen.findByLabelText("浏览器文件夹");
		fireEvent.change(select, { target: { value: "empty" } });
		expect(
			await screen.findByText(
				"此浏览器中的全部书签 / Bookmarks bar / Old bar / 无标题文件夹",
			),
		).toBeTruthy();
		fireEvent.click(await enabledButton(document.body, "关联文件夹"));
		await waitFor(() =>
			expect(client.upsertBinding).toHaveBeenCalledWith(
				expect.objectContaining({
					localAnchorExternalId: "empty",
					localAnchorTitle: "",
				}),
			),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("tells a first reconcile from a synced link", async () => {
		const client = syncClient();
		client.listBindings.mockResolvedValue([
			binding,
			{
				...binding,
				id: "binding-2",
				localAnchorExternalId: "201",
				baseClock: 45,
				lastSyncedAt: "2026-12-01T00:00:00Z",
			},
		]);
		const { app, panel } = await open(client);
		expect(await within(panel).findByText("Initial Reconcile")).toBeTruthy();
		fireEvent.change(within(panel).getByLabelText("Browser folder"), {
			target: { value: "201" },
		});
		expect(await within(panel).findByText("Synced @ clock 45")).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("reads from the browser folder to the library, then to what this run leaves out", async () => {
		const client = syncClient();
		client.listBindings.mockResolvedValue([binding]);
		const { panel } = await open(client);
		const stops = [
			await within(panel).findByLabelText("Browser folder"),
			within(panel).getByRole("group", { name: "Direction" }),
			within(panel).getByLabelText("Amagi library"),
			within(panel).getByText("Leave folders out"),
			await within(panel).findByRole("button", { name: "Preview merge" }),
		];
		for (const [index, stop] of stops.slice(1).entries()) {
			expect(
				stops[index].compareDocumentPosition(stop) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		}
	});

	it("links a folder to a library folder before offering a preview", async () => {
		const client = syncClient();
		client.listBindings.mockResolvedValue([]);
		const { panel } = await open(client);
		expect(await within(panel).findByText("Not linked yet")).toBeTruthy();
		fireEvent.change(await within(panel).findByLabelText("Browser folder"), {
			target: { value: "1" },
		});
		expect(
			within(panel).queryByRole("button", { name: "Preview merge" }),
		).toBeNull();
		fireEvent.change(await within(panel).findByLabelText("Amagi folder"), {
			target: { value: "rust" },
		});
		fireEvent.click(
			within(panel).getByRole("radio", { name: "Browser to cloud" }),
		);
		fireEvent.click(await enabledButton(panel, "Link folder"));
		await within(panel).findByRole("button", { name: "Preview merge" });
		expect(client.upsertBinding).toHaveBeenCalledWith({
			libraryId: "library",
			profileId: null,
			remoteSubtreeRootId: "rust",
			localAnchorExternalId: "1",
			localAnchorTitle: "Bookmarks bar",
			direction: "push",
			enabled: true,
		});
	});

	it("saves a changed direction first, and drops the preview it outdates", async () => {
		const client = syncClient(planOf([]));
		const { panel } = await openPreview(client);
		fireEvent.click(
			within(panel).getByRole("radio", { name: "Cloud to browser" }),
		);
		await waitFor(() =>
			expect(
				within(panel).queryByRole("region", { name: "Merge preview" }),
			).toBeNull(),
		);
		fireEvent.click(await enabledButton(panel, "Save link"));
		await within(panel).findByRole("button", { name: "Preview merge" });
		expect(client.upsertBinding).toHaveBeenCalledWith(
			expect.objectContaining({
				direction: "pull",
				remoteSubtreeRootId: "root",
			}),
		);
	});

	it("links the whole writable browser tree to a new library root in both directions", async () => {
		const client = syncClient();
		client.listBindings.mockResolvedValue([]);
		const { panel } = await open(client);
		await within(panel).findByText(/Top-level browser folders/);
		fireEvent.click(await enabledButton(panel, "Link folder"));
		await waitFor(() =>
			expect(client.upsertBinding).toHaveBeenCalledWith(
				expect.objectContaining({
					localAnchorExternalId: "0",
					remoteSubtreeRootId: null,
					direction: "bidirectional",
				}),
			),
		);
		await enabledButton(panel, "Preview merge");
	});
	it("routes a restricted top-level item into a writable peer folder", async () => {
		const folder = item({
			itemId: "folder",
			nodeType: "folder",
			mergedTitle: "Toolbar",
			localState: { title: "Toolbar", url: null, parentPath: "" },
		});
		const client = syncClient(
			planOf([
				folder,
				{ ...folder, itemId: "locked", peerChildrenLocked: true },
				item({
					itemId: "new",
					mergedTitle: "New",
					tier: "hard_conflict",
					action: "conflict",
					conflictKind: "peer_write_restricted",
					allowedResolutions: ["custom_edit"],
				}),
			]),
		);
		const { preview } = await openPreview(client);
		fireEvent.click(
			await enabledButton(preview, "Choose destination folder: New"),
		);
		const field = await within(preview).findByRole<HTMLSelectElement>(
			"combobox",
			{ name: /Choose destination folder/ },
		);
		expect(Array.from(field.options, (o) => o.value)).toEqual(["", "folder"]);
		fireEvent.change(field, { target: { value: "folder" } });
		await waitFor(() =>
			expect(client.resolve.mock.calls[0]?.[0].request.itemResolutions).toEqual(
				[
					{
						itemId: "new",
						decision: "custom_edit",
						customParentItemId: "folder",
					},
				],
			),
		);
	});
	it("offers normal libraries only", async () => {
		const { panel } = await open(syncClient(), {
			client: {
				listLibraries: async () => [
					testLibrary,
					{
						...testLibrary,
						id: "vault",
						kind: "vault" as const,
						name: "Secrets",
					},
				],
			},
		});
		const select =
			await within(panel).findByLabelText<HTMLSelectElement>("Amagi library");
		expect([...select.options].map((option) => option.textContent)).toEqual([
			"Daily library",
		]);
	});

	it("unlinks", async () => {
		const client = syncClient();
		const { panel } = await open(client);
		fireEvent.click(await enabledButton(panel, "Unlink"));
		expect(await within(panel).findByText("Not linked yet")).toBeTruthy();
		expect(client.deleteBinding).toHaveBeenCalledWith({
			bindingId: "binding-1",
		});
	});

	it("says why a preview failed", async () => {
		const client = syncClient();
		client.preview.mockRejectedValue(
			Object.assign(new Error("The folder is gone."), {
				code: "local_anchor_not_found",
			}),
		);
		const { panel } = await open(client);
		fireEvent.click(await enabledButton(panel, "Preview merge"));
		expect(
			await within(panel).findByText(
				"The linked browser folder no longer exists.",
			),
		).toBeTruthy();
	});
});

describe("Scenario A: a wrapped root", () => {
	const wrapped = planOf(
		[
			item({
				itemId: "old-bar",
				nodeType: "folder",
				mergedTitle: "Old bar",
				action: "match_only",
			}),
			item({
				itemId: "book",
				mergedTitle: "The Rust Book",
				mergedParentItemId: "old-bar",
				action: "match_only",
			}),
		],
		{
			isInitialReconcile: true,
			wrapperRootSuggestion: {
				suggestionId: "wrapper:200",
				wrapperExternalId: "200",
				wrapperTitle: "Old Chrome Bar",
				innerExternalId: "201",
				coveredNodeCount: 118,
				coverageRatio: 0.983,
				resolution: "pending",
			},
		},
	);

	it("explains the wrapper, takes a decision, and follows the link inwards", async () => {
		const client = syncClient(wrapped);
		client.resolve.mockResolvedValue({
			...wrapped,
			wrapperRootSuggestion: {
				...(wrapped.wrapperRootSuggestion as NonNullable<
					LocalMergePlan["wrapperRootSuggestion"]
				>),
				resolution: "reanchor_to_inner_root",
			},
		});
		client.applyAndAck.mockImplementation(async () => {
			client.listBindings.mockResolvedValue([
				{ ...binding, localAnchorExternalId: "201", baseClock: 45 },
			]);
			return {
				planId: "plan-1",
				bindingId: "binding-1",
				baseClock: 45,
				localAnchorExternalId: "201",
				localChanges: 0,
			};
		});
		const { app, panel, preview } = await openPreview(client);
		const card = within(preview).getByRole("region", {
			name: "“Old Chrome Bar” was put around your synced bookmarks",
		});
		expect(card.textContent).toContain("118 items (98%)");
		expect(
			within(card)
				.getAllByRole("button")
				.map((button) => button.getAttribute("aria-pressed")),
		).toEqual(["false", "false", "false"]);

		fireEvent.click(
			within(card).getByRole("button", {
				name: "Link the inner folder instead",
			}),
		);
		await waitFor(() =>
			expect(
				within(card)
					.getByRole("button", { name: "Link the inner folder instead" })
					.getAttribute("aria-pressed"),
			).toBe("true"),
		);
		expect(client.resolve).toHaveBeenCalledWith({
			planId: "plan-1",
			request: {
				itemResolutions: [],
				wrapperDecision: "reanchor_to_inner_root",
				bulkAction: null,
			},
		});

		fireEvent.click(await enabledButton(preview, "Apply merge"));
		fireEvent.click(
			within(await screen.findByRole("dialog")).getByRole("button", {
				name: "Apply merge",
			}),
		);
		await waitFor(() =>
			expect(
				within(panel).getByLabelText<HTMLSelectElement>("Browser folder").value,
			).toBe("201"),
		);
		expect(await within(panel).findByText("Synced @ clock 45")).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it.each([
		["Add the new folder to the cloud", "sync_wrapper_to_cloud"],
		["Keep the cloud’s flat structure", "flatten_wrapper_locally"],
	])("sends “%s”", async (name, wrapperDecision) => {
		const client = syncClient(wrapped);
		const { preview } = await openPreview(client);
		fireEvent.click(await enabledButton(preview, name));
		await waitFor(() =>
			expect(client.resolve).toHaveBeenCalledWith(
				expect.objectContaining({
					request: expect.objectContaining({ wrapperDecision }),
				}),
			),
		);
	});

	it("keeps the auto-merged items folded away until asked", async () => {
		const { preview } = await openPreview(syncClient(wrapped));
		const toggle = within(preview).getByRole("button", {
			name: "2 items auto-merged",
		});
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(within(preview).queryByText("The Rust Book")).toBeNull();
		fireEvent.click(toggle);
		expect(await within(preview).findByText("The Rust Book")).toBeTruthy();
		expect(within(preview).getAllByText("Auto-merged")).toHaveLength(2);
	});

	it("waits for the decision when the server holds the plan back", async () => {
		const { preview } = await openPreview(
			syncClient({ ...wrapped, status: "draft" }),
		);
		expect(
			within(preview).getByText(
				"Choose what to do with the wrapping folder first.",
			),
		).toBeTruthy();
		expect(
			within(preview).getByRole<HTMLButtonElement>("button", {
				name: "Apply merge",
			}).disabled,
		).toBe(true);
	});
});

describe("Scenario B: a suggested match", () => {
	const suggested = item({
		itemId: "renamed-folder",
		tier: "suggested",
		action: "pull_update",
		nodeType: "folder",
		mergedTitle: "Rust reading",
		mergedUrl: null,
		confidence: 0.78,
		matchReason: "fuzzy_folder_similarity",
		evidence: [
			"same_host:doc.rust-lang.org",
			"title_similarity:0.84",
			"moved_folder",
			"brand_new_signal:7",
		],
		allowedResolutions: ["accept_match", "split_match"],
	});
	const child = item({
		itemId: "child",
		tier: "suggested",
		mergedTitle: "The Rust Book",
		mergedParentItemId: "renamed-folder",
		confidence: 0.7,
		allowedResolutions: ["accept_match", "split_match"],
	});

	it("shows how sure it is and why, and does not hold Apply back", async () => {
		const { app, preview } = await openPreview(
			syncClient(planOf([suggested, child])),
		);
		const tier = within(preview).getByRole("region", {
			name: "Suggested matches",
		});
		expect(within(tier).getByText("78%")).toBeTruthy();
		expect(
			within(within(tier).getAllByRole("list", { name: "Why these match" })[0])
				.getAllByRole("listitem")
				.map((pill) => pill.textContent),
		).toEqual([
			"Similar name and contents",
			"Same site: doc.rust-lang.org",
			"Similar title: 84%",
			"Moved to another folder",
			"Brand new signal: 7",
		]);
		await enabledButton(preview, "Apply merge");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("splits a folder and shows what the server made of its contents", async () => {
		const client = syncClient(planOf([suggested, child]));
		client.resolve.mockResolvedValue(
			planOf([
				item({
					itemId: "local:10",
					action: "split_keep_both",
					mergedTitle: "Rust reading (browser)",
				}),
				item({
					itemId: "server:1",
					action: "pull_create",
					mergedTitle: "Rust reading (cloud)",
				}),
				item({
					itemId: "child",
					action: "push_create",
					mergedTitle: "The Rust Book",
				}),
			]),
		);
		const { preview } = await openPreview(client);
		fireEvent.click(
			await enabledButton(
				preview,
				"Undo match (split into separate items): Rust reading",
			),
		);
		await waitFor(() =>
			expect(
				within(preview).queryByRole("region", { name: "Suggested matches" }),
			).toBeNull(),
		);
		expect(client.resolve).toHaveBeenCalledWith({
			planId: "plan-1",
			request: {
				itemResolutions: [
					{ itemId: "renamed-folder", decision: "split_match" },
				],
				wrapperDecision: null,
				bulkAction: null,
			},
		});
		fireEvent.click(await enabledButton(preview, "3 items auto-merged"));
		expect(
			await within(preview).findByText("Kept as separate items"),
		).toBeTruthy();
		expect(within(preview).getByText("Add to the peer")).toBeTruthy();
		expect(within(preview).getByText("Add to the cloud")).toBeTruthy();
	});

	it("marks an accepted match", async () => {
		const client = syncClient(planOf([suggested]));
		client.resolve.mockResolvedValue(
			planOf([{ ...suggested, resolution: "accept_match" }]),
		);
		const { preview } = await openPreview(client);
		const accept = await enabledButton(preview, "Accept: Rust reading");
		fireEvent.click(accept);
		await waitFor(() =>
			expect(
				within(preview)
					.getByRole("button", { name: "Accept: Rust reading" })
					.getAttribute("aria-pressed"),
			).toBe("true"),
		);
	});

	it("keeps the plan when a decision could not be saved", async () => {
		const client = syncClient(planOf([suggested]));
		client.resolve.mockRejectedValue(
			Object.assign(new Error("head moved"), { code: "plan_stale" }),
		);
		const { panel, preview } = await openPreview(client);
		fireEvent.click(await enabledButton(preview, "Accept: Rust reading"));
		expect(
			await within(panel).findByText(
				"The cloud changed after the preview. Preview again.",
			),
		).toBeTruthy();
		await enabledButton(preview, "Accept: Rust reading");
	});
});

describe("Scenario C: hard conflicts", () => {
	const update = item({
		itemId: "update",
		tier: "hard_conflict",
		action: "conflict",
		conflictKind: "concurrent_update",
		mergedTitle: "Wiki",
		baseState: { title: "Wiki", url: "http://wiki/", parentPath: "Dev" },
		localState: { title: "Wiki", url: "http://wiki/a", parentPath: "Dev" },
		remoteState: { title: "Wiki", url: "http://wiki/b", parentPath: "Dev" },
		allowedResolutions: ["keep_local", "keep_remote", "keep_both"],
	});
	const cycle = item({
		itemId: "cycle",
		tier: "hard_conflict",
		action: "conflict",
		conflictKind: "move_cycle",
		nodeType: "folder",
		mergedTitle: "Archive",
		mergedParentItemId: "cycle",
		allowedResolutions: ["keep_local", "keep_remote"],
	});

	it("blocks Apply until each is resolved, then applies and acknowledges", async () => {
		const client = syncClient(planOf([update, cycle]));
		client.resolve
			.mockResolvedValueOnce(
				planOf([{ ...update, resolution: "keep_remote" }, cycle]),
			)
			.mockResolvedValueOnce(
				planOf([
					{ ...update, resolution: "keep_remote" },
					{ ...cycle, resolution: "keep_local" },
				]),
			);
		const { app, panel, preview } = await openPreview(client);
		const apply = within(preview).getByRole<HTMLButtonElement>("button", {
			name: "Apply merge",
		});
		const tier = within(preview).getByRole("region", { name: "Conflicts" });
		expect(apply.disabled).toBe(true);
		expect(
			within(preview).getByText("Resolve 2 conflicts to apply."),
		).toBeTruthy();
		expect(
			within(tier).getByText("Both sides changed this item differently"),
		).toBeTruthy();
		expect(within(tier).getByText("http://wiki/a")).toBeTruthy();
		expect(within(tier).getByText("http://wiki/b")).toBeTruthy();
		// Keeping both sides of a cycle is not on offer.
		expect(
			within(tier).queryByRole("button", { name: "Keep both: Archive" }),
		).toBeNull();

		fireEvent.click(await enabledButton(tier, "Keep cloud: Wiki"));
		expect(
			await within(preview).findByText("Resolve 1 conflict to apply."),
		).toBeTruthy();
		expect(apply.disabled).toBe(true);
		expect(within(preview).getByText("1 of 2 resolved")).toBeTruthy();

		fireEvent.click(await enabledButton(tier, "Keep peer version: Archive"));
		await waitFor(() => expect(apply.disabled).toBe(false));
		expect(
			client.resolve.mock.calls.map(
				([options]) => options.request.itemResolutions,
			),
		).toEqual([
			[{ itemId: "update", decision: "keep_remote" }],
			[{ itemId: "cycle", decision: "keep_local" }],
		]);

		client.listBindings.mockResolvedValue([
			{ ...binding, baseClock: 45, lastSyncedAt: "2026-12-01T00:00:00Z" },
		]);
		fireEvent.click(apply);
		expect(client.applyAndAck).not.toHaveBeenCalled();
		fireEvent.click(
			within(await screen.findByRole("dialog")).getByRole("button", {
				name: "Apply merge",
			}),
		);
		await waitFor(() =>
			expect(
				within(panel).queryByRole("region", { name: "Merge preview" }),
			).toBeNull(),
		);
		expect(client.applyAndAck).toHaveBeenCalledWith({
			planId: "plan-1",
			binding: {
				id: "binding-1",
				libraryId: "library",
				profileId: null,
				remoteSubtreeRootId: "root",
				localAnchorExternalId: "1",
			},
		});
		expect(toastMock.success).toHaveBeenCalledWith("Merge applied.", {
			description: "Synced @ clock 45",
		});
		expect(await within(panel).findByText("Synced @ clock 45")).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("keeps a half-applied plan so it can be finished", async () => {
		const client = syncClient(planOf([]));
		client.applyAndAck.mockRejectedValueOnce(
			Object.assign(new Error("browser refused"), {
				code: "local_apply_incomplete",
			}),
		);
		const { panel, preview } = await openPreview(client);
		const applyOnce = async () => {
			fireEvent.click(await enabledButton(preview, "Apply merge"));
			fireEvent.click(
				within(await screen.findByRole("dialog")).getByRole("button", {
					name: "Apply merge",
				}),
			);
		};
		await applyOnce();
		expect(
			await within(panel).findByText(/Apply again to finish/),
		).toBeTruthy();
		await applyOnce();
		await waitFor(() => expect(toastMock.success).toHaveBeenCalled());
		expect(client.applyAndAck).toHaveBeenCalledTimes(2);
	});

	it("says after a reload that the last sync is unfinished, until it is previewed again", async () => {
		const client = syncClient();
		const readStatus = vi
			.fn<NonNullable<LocalBookmarkSyncClient["readStatus"]>>()
			.mockResolvedValueOnce({ status: "recovery-required", message: "" })
			.mockResolvedValue({ status: "synced", message: "" });
		const { app, panel } = await open({ ...client, readStatus });
		expect(
			await within(panel).findByText(
				"The last sync is not finished in this browser",
			),
		).toBeTruthy();
		fireEvent.click(await enabledButton(panel, "Preview merge"));
		await within(panel).findByRole("region", { name: "Merge preview" });
		await waitFor(() => expect(readStatus).toHaveBeenCalledTimes(2));
		expect(
			within(panel).queryByText(
				"The last sync is not finished in this browser",
			),
		).toBeNull();
		expect(app.solidDiagnostics()).toEqual([]);
	});
});

function conflict(
	overrides: Partial<LocalMergePlanItem> & { itemId: string },
): LocalMergePlanItem {
	return item({
		tier: "hard_conflict",
		action: "conflict",
		conflictKind: "concurrent_update",
		allowedResolutions: [
			"keep_local",
			"keep_remote",
			"keep_both",
			"custom_edit",
		],
		...overrides,
	});
}

const titleConflict = conflict({
	itemId: "title",
	mergedTitle: "Wiki",
	mergedUrl: "https://wiki.example/",
	baseState: {
		title: "Wiki",
		url: "https://wiki.example/",
		parentPath: "Dev",
	},
	localState: {
		title: "Team wiki",
		url: "https://wiki.example/",
		parentPath: "Dev",
	},
	remoteState: {
		title: "Wiki (new)",
		url: "https://wiki.example/",
		parentPath: "Dev/Docs",
	},
});
const urlConflict = conflict({
	itemId: "url",
	mergedTitle: "Blog",
	localState: { title: "Blog", url: "http://blog/a", parentPath: "" },
	remoteState: { title: "Blog", url: "http://blog/b", parentPath: "" },
});
const suggestion = item({
	itemId: "suggestion",
	tier: "suggested",
	action: "match_only",
	mergedTitle: "Rust Book",
	confidence: 0.78,
	allowedResolutions: ["accept_match", "split_match"],
});
const bulkRequest = (kind: string) => ({
	planId: "plan-1",
	request: {
		itemResolutions: [],
		wrapperDecision: null,
		bulkAction: { kind, conflictKindFilter: null },
	},
});

function enter(input: HTMLElement, value: string) {
	fireEvent.input(input, { target: { value } });
	flush();
}

function rowOf(container: HTMLElement, itemId: string) {
	const row = [
		...container.querySelectorAll<HTMLElement>("[data-item-id]"),
	].find((element) => element.dataset.itemId === itemId);
	if (!row) {
		throw new Error(`no row for ${itemId}`);
	}
	return row;
}

describe("Magic wand", () => {
	it.each([
		["Accept all suggested matches 1", "accept_all_suggested"],
		["Keep peer version for all 2", "resolve_conflicts_keep_local"],
		["Keep cloud for all 2", "resolve_conflicts_keep_remote"],
		["Keep both for all 2", "resolve_conflicts_keep_both"],
		["Keep the cloud’s titles 1", "resolve_title_conflicts_keep_remote"],
		["Keep peer titles 1", "resolve_title_conflicts_keep_local"],
	])("sends “%s” as one bulk action", async (name, kind) => {
		const client = syncClient(planOf([titleConflict, urlConflict, suggestion]));
		const { app, preview } = await openPreview(client);
		fireEvent.click(await enabledButton(preview, name));
		await waitFor(() =>
			expect(client.resolve).toHaveBeenCalledWith(bulkRequest(kind)),
		);
		expect(client.resolve).toHaveBeenCalledTimes(1);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("shows what a bulk action decided, then resets all of it", async () => {
		const items = [titleConflict, urlConflict];
		const client = syncClient(planOf(items));
		client.resolve
			.mockResolvedValueOnce(
				planOf(items.map((entry) => ({ ...entry, resolution: "keep_remote" }))),
			)
			.mockResolvedValueOnce(planOf(items));
		const { app, preview } = await openPreview(client);
		fireEvent.click(await enabledButton(preview, "Keep cloud for all 2"));
		expect(await within(preview).findByText("2 of 2 resolved")).toBeTruthy();
		await enabledButton(preview, "Apply merge");
		expect(
			within(preview).getByRole<HTMLButtonElement>("button", {
				name: "Keep cloud for all 0",
			}).disabled,
		).toBe(true);

		fireEvent.click(await enabledButton(preview, "Reset all decisions"));
		expect(await within(preview).findByText("0 of 2 resolved")).toBeTruthy();
		expect(client.resolve).toHaveBeenLastCalledWith({
			planId: "plan-1",
			request: {
				itemResolutions: [],
				wrapperDecision: null,
				bulkAction: null,
				clearResolutions: true,
			},
		});
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("says why a bulk action failed and keeps the plan", async () => {
		const client = syncClient(planOf([titleConflict]));
		client.resolve.mockRejectedValue(
			Object.assign(new Error("late"), { code: "plan_expired" }),
		);
		const { panel, preview } = await openPreview(client);
		fireEvent.click(await enabledButton(preview, "Keep cloud for all 1"));
		expect(
			await within(panel).findByText(
				"This preview has expired. Preview again.",
			),
		).toBeTruthy();
		await enabledButton(preview, "Keep cloud for all 1");
	});

	it("decides nothing more on a plan that is only left to finish", async () => {
		const { preview } = await openPreview(
			syncClient(planOf([suggestion], { status: "applied" })),
		);
		await enabledButton(preview, "Apply merge");
		expect(
			within(preview).getByRole<HTMLButtonElement>("button", {
				name: "Magic wand",
			}).disabled,
		).toBe(true);
	});

	it("resets what was decided about a wrapper", async () => {
		const client = syncClient(
			planOf([item({ itemId: "a" })], {
				wrapperRootSuggestion: {
					suggestionId: "wrapper:200",
					wrapperExternalId: "200",
					wrapperTitle: "Wrapper",
					innerExternalId: "201",
					coveredNodeCount: 3,
					coverageRatio: 1,
					resolution: "flatten_wrapper_locally",
				},
			}),
		);
		const { preview } = await openPreview(client);
		fireEvent.click(await enabledButton(preview, "Reset decision"));
		await waitFor(() =>
			expect(client.resolve).toHaveBeenCalledWith(
				expect.objectContaining({
					request: expect.objectContaining({ resetItemIds: ["wrapper:200"] }),
				}),
			),
		);
	});
});

describe("Conflict navigator and filters", () => {
	const folder = item({
		itemId: "folder",
		nodeType: "folder",
		mergedTitle: "Reading",
		mergedUrl: null,
	});
	const leaf = item({
		itemId: "leaf",
		mergedTitle: "Sagas",
		mergedUrl: "https://sagas.example/",
		mergedParentItemId: "folder",
	});
	const other = item({ itemId: "other", mergedTitle: "Elsewhere" });

	it("walks the undecided conflicts around both ends", async () => {
		const settled = conflict({ itemId: "settled", resolution: "keep_local" });
		const { app, preview } = await openPreview(
			syncClient(planOf([titleConflict, settled, urlConflict])),
		);
		const next = await enabledButton(preview, "Next conflict");
		const expectCurrent = (itemId: string) =>
			waitFor(() => {
				expect(document.activeElement).toBe(rowOf(preview, itemId));
				expect(rowOf(preview, itemId).getAttribute("aria-current")).toBe(
					"true",
				);
				expect(preview.querySelectorAll("[aria-current]")).toHaveLength(1);
			});
		fireEvent.click(next);
		await expectCurrent("title");
		fireEvent.click(next);
		await expectCurrent("url");
		fireEvent.click(next);
		await expectCurrent("title");
		fireEvent.click(
			within(preview).getByRole("button", { name: "Previous conflict" }),
		);
		await expectCurrent("url");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("brings back and opens a conflict the filters or the reader hid", async () => {
		const { app, preview } = await openPreview(
			syncClient(planOf([titleConflict, suggestion])),
		);
		const toggle = within(rowOf(preview, "title")).getByRole("button", {
			name: "Wiki",
		});
		fireEvent.click(toggle);
		await waitFor(() =>
			expect(toggle.getAttribute("aria-expanded")).toBe("false"),
		);
		fireEvent.click(await enabledButton(preview, "Suggested 1"));
		fireEvent.input(
			within(preview).getByRole("searchbox", { name: "Search this preview" }),
			{ target: { value: "rust" } },
		);
		await waitFor(() =>
			expect(
				within(preview).queryByRole("region", { name: "Conflicts" }),
			).toBeNull(),
		);
		fireEvent.click(await enabledButton(preview, "Next conflict"));
		await waitFor(() =>
			expect(document.activeElement).toBe(rowOf(preview, "title")),
		);
		expect(
			within(rowOf(preview, "title"))
				.getByRole("button", { name: "Wiki" })
				.getAttribute("aria-expanded"),
		).toBe("true");
		expect(within(preview).getByRole<HTMLInputElement>("searchbox").value).toBe(
			"",
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("has nothing to walk once every conflict is decided", async () => {
		const { preview } = await openPreview(
			syncClient(planOf([{ ...titleConflict, resolution: "keep_both" }])),
		);
		for (const name of ["Previous conflict", "Next conflict"]) {
			expect(
				within(preview).getByRole<HTMLButtonElement>("button", { name })
					.disabled,
			).toBe(true);
		}
	});

	it("shows one tier at a time", async () => {
		const { app, preview } = await openPreview(
			syncClient(planOf([titleConflict, suggestion, folder, leaf, other])),
		);
		const regions = () =>
			["Conflicts", "Suggested matches", "Auto-merged"].filter(
				(name) => within(preview).queryByRole("region", { name }) !== null,
			);
		expect(regions()).toHaveLength(3);
		for (const [chip, shown] of [
			["Hard conflicts 1", "Conflicts"],
			["Suggested 1", "Suggested matches"],
			["Auto-resolved 3", "Auto-merged"],
		] as const) {
			const button = await enabledButton(preview, chip);
			fireEvent.click(button);
			await waitFor(() => expect(regions()).toEqual([shown]));
			expect(button.getAttribute("aria-pressed")).toBe("true");
		}
		// Asking for the auto-merged items lays them out.
		expect(within(preview).getByText("Sagas")).toBeTruthy();
		fireEvent.click(await enabledButton(preview, "All 5"));
		await waitFor(() => expect(regions()).toHaveLength(3));
		expect(within(preview).queryByText("Sagas")).toBeNull();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("searches titles, addresses and folders, keeping the folders above", async () => {
		const { app, preview } = await openPreview(
			syncClient(planOf([titleConflict, suggestion, folder, leaf, other])),
		);
		const search = within(preview).getByRole("searchbox", {
			name: "Search this preview",
		});
		const type = (value: string) =>
			fireEvent.input(search, { target: { value } });
		type("SAGAS.example");
		const tree = await within(preview).findByRole("region", {
			name: "Auto-merged",
		});
		expect(await within(tree).findByText("Sagas")).toBeTruthy();
		expect(within(tree).getByText("Reading")).toBeTruthy();
		expect(within(tree).queryByText("Elsewhere")).toBeNull();
		expect(
			within(preview).queryByRole("region", { name: "Conflicts" }),
		).toBeNull();

		// Only the cloud has it in this folder.
		type("dev/docs");
		expect(
			await within(preview).findByRole("region", { name: "Conflicts" }),
		).toBeTruthy();
		await waitFor(() =>
			expect(
				within(preview).queryByRole("region", { name: "Auto-merged" }),
			).toBeNull(),
		);

		type("nothing like it");
		expect(await within(preview).findByText("No items match.")).toBeTruthy();
		fireEvent.click(await enabledButton(preview, "Show all"));
		expect(
			await within(preview).findByRole("region", { name: "Conflicts" }),
		).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});
});

describe("3-way comparison and custom edit", () => {
	it("shows the planned browser address alongside the original address", async () => {
		const { preview } = await openPreview(
			syncClient(
				planOf([
					item({
						itemId: "page",
						action: "pull_create",
						mergedUrl: "custom:example",
						projectedLocalUrl: "native://example/",
					}),
				]),
			),
		);
		expect(
			await within(preview).findByText(
				"The target may save custom:example as native://example/.",
			),
		).toBeTruthy();
	});

	it("sets the versions side by side and marks what changed", async () => {
		const { app, preview } = await openPreview(
			syncClient(planOf([titleConflict, suggestion])),
		);
		const row = rowOf(preview, "title");
		const versions = within(row).getByRole("list", {
			name: "Versions of Wiki",
		});
		const [base, local, remote] = within(versions).getAllByRole("listitem");
		expect(
			[base, local, remote].map((version) =>
				version.getAttribute("aria-label"),
			),
		).toEqual(["Last synced", "Sync peer", "Cloud"]);
		const marked = (version: HTMLElement) =>
			[...version.querySelectorAll("mark")].map((mark) => mark.textContent);
		expect(marked(base)).toEqual([]);
		expect(marked(local)).toEqual(["Team wiki"]);
		expect(marked(remote)).toEqual(["Wiki (new)", "In Dev/Docs"]);

		// What is not in conflict opens on demand, from any tier.
		const suggested = rowOf(preview, "suggestion");
		expect(within(suggested).queryByText("Not present")).toBeNull();
		fireEvent.click(
			within(suggested).getByRole("button", { name: "Rust Book" }),
		);
		expect(await within(suggested).findAllByText("Not present")).toHaveLength(
			3,
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("takes an edited outcome, and takes it back", async () => {
		const client = syncClient(planOf([titleConflict]));
		const edited = {
			...titleConflict,
			mergedTitle: "Our wiki",
			mergedUrl: "https://wiki.example/home",
			resolution: "custom_edit" as const,
		};
		client.resolve
			.mockResolvedValueOnce(planOf([edited]))
			.mockResolvedValueOnce(planOf([titleConflict]));
		const { app, preview } = await openPreview(client);
		fireEvent.click(await enabledButton(preview, "Edit manually: Wiki"));
		const form = await within(preview).findByRole("form", {
			name: "Edit the outcome of Wiki",
		});
		const title = within(form).getByLabelText<HTMLInputElement>("Final title");
		const url = within(form).getByLabelText<HTMLInputElement>("Final address");
		expect([title.value, url.value]).toEqual(["Wiki", "https://wiki.example/"]);

		enter(title, "  ");
		enter(url, "not an address");
		fireEvent.submit(form);
		expect(await within(form).findByText("Enter a title.")).toBeTruthy();
		expect(within(form).getAllByRole("alert")).toHaveLength(2);
		expect(client.resolve).not.toHaveBeenCalled();

		enter(title, " Our wiki ");
		enter(url, "wiki.example/home");
		fireEvent.submit(form);
		await waitFor(() =>
			expect(client.resolve).toHaveBeenLastCalledWith({
				planId: "plan-1",
				request: {
					itemResolutions: [
						{
							itemId: "title",
							decision: "custom_edit",
							customTitle: "Our wiki",
							customUrl: "https://wiki.example/home",
						},
					],
					wrapperDecision: null,
					bulkAction: null,
				},
			}),
		);
		const reset = await enabledButton(preview, "Reset decision: Our wiki");
		expect(within(preview).queryByRole("form")).toBeNull();
		expect(
			within(preview)
				.getByRole("button", { name: "Edit manually: Our wiki" })
				.getAttribute("aria-pressed"),
		).toBe("true");

		fireEvent.click(reset);
		await waitFor(() =>
			expect(
				within(preview).queryByRole("button", { name: /^Reset decision/ }),
			).toBeNull(),
		);
		expect(client.resolve).toHaveBeenLastCalledWith({
			planId: "plan-1",
			request: {
				itemResolutions: [],
				wrapperDecision: null,
				bulkAction: null,
				resetItemIds: ["title"],
			},
		});
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("edits only the title of a folder, and keeps a draft that was refused", async () => {
		const client = syncClient(
			planOf([
				conflict({
					itemId: "dir",
					nodeType: "folder",
					mergedTitle: "Docs",
					mergedUrl: null,
				}),
			]),
		);
		client.resolve.mockRejectedValue(
			Object.assign(new Error("no"), { code: "item_resolution_invalid" }),
		);
		const { panel, preview } = await openPreview(client);
		fireEvent.click(await enabledButton(preview, "Edit manually: Docs"));
		const form = await within(preview).findByRole("form");
		expect(within(form).queryByLabelText("Final address")).toBeNull();
		const title = within(form).getByLabelText<HTMLInputElement>("Final title");
		enter(title, "Handbook");
		fireEvent.submit(form);
		expect(
			await within(panel).findByText("The decision was not saved"),
		).toBeTruthy();
		expect(client.resolve.mock.calls[0]?.[0].request.itemResolutions).toEqual([
			{
				itemId: "dir",
				decision: "custom_edit",
				customTitle: "Handbook",
				customUrl: null,
			},
		]);
		expect(title.isConnected && title.value).toBe("Handbook");
	});

	it("offers it only where the server does, and never for a separator", async () => {
		const { preview } = await openPreview(
			syncClient(
				planOf([
					conflict({
						itemId: "readonly",
						conflictKind: "projection_violation",
						allowedResolutions: ["keep_remote"],
					}),
					conflict({ itemId: "line", nodeType: "separator", mergedTitle: "" }),
				]),
			),
		);
		expect(
			within(preview).queryByRole("button", { name: /^Edit manually/ }),
		).toBeNull();
	});

	it("resets an accepted match from the auto-merged items", async () => {
		const client = syncClient(
			planOf([
				{
					...suggestion,
					tier: "auto_resolved",
					resolution: "accept_match",
					allowedResolutions: [],
				},
			]),
		);
		const { preview } = await openPreview(client);
		fireEvent.click(await enabledButton(preview, "Auto-resolved 1"));
		fireEvent.click(await enabledButton(preview, "Reset decision: Rust Book"));
		await waitFor(() =>
			expect(client.resolve).toHaveBeenCalledWith(
				expect.objectContaining({
					request: expect.objectContaining({ resetItemIds: ["suggestion"] }),
				}),
			),
		);
	});

	it("reads in Chinese throughout", async () => {
		const { t } = createI18n(() => ClientLocale.ZhCn);
		expect([
			t("syncPlan.magicWand"),
			t("syncPlan.customEditOf", { title: "Wiki" }),
			t("syncPlan.versionsOf", { title: "Wiki" }),
		]).toEqual(["魔棒", "编辑“Wiki”的最终内容", "“Wiki”的各版本"]);
	});
});

describe("merge plan model", () => {
	it("keeps only the folders above what a search finds", () => {
		const rows = mergePlanRows(
			[
				item({ itemId: "a", nodeType: "folder" }),
				item({ itemId: "a1", mergedParentItemId: "a" }),
				item({ itemId: "a2", mergedParentItemId: "a" }),
				item({ itemId: "b", nodeType: "folder" }),
				item({ itemId: "b1", mergedParentItemId: "b" }),
			],
			"auto_resolved",
		);
		expect(
			searchMergePlanRows(rows, "A2 .example").map((row) => [
				row.item.itemId,
				row.isContext,
			]),
		).toEqual([
			["a", true],
			["a2", false],
		]);
		// A folder's name is part of the path of what it holds.
		expect(
			searchMergePlanRows(rows, "b").map((row) => row.item.itemId),
		).toEqual(["b", "b1"]);
		expect(searchMergePlanRows(rows, "  ")).toEqual(rows);
	});

	it("steps over decided conflicts and stops when none is left", () => {
		const rows = mergePlanRows(
			[
				conflict({ itemId: "a", resolution: "keep_local" }),
				conflict({ itemId: "b" }),
				conflict({ itemId: "c" }),
			],
			"hard_conflict",
		);
		const step = (currentId: string | null, by: 1 | -1) =>
			adjacentConflict({ rows, currentId, step: by })?.item.itemId;
		expect([
			step(null, 1),
			step(null, -1),
			step("b", 1),
			step("c", 1),
			step("b", -1),
			step("a", 1),
		]).toEqual(["b", "c", "c", "b", "c", "b"]);
		expect(
			adjacentConflict({ rows: rows.slice(0, 1), currentId: "a", step: 1 }),
		).toBeNull();
		expect(
			adjacentConflict({ rows: [], currentId: null, step: -1 }),
		).toBeNull();
	});

	it("counts only what a bulk action may decide", () => {
		const items = [
			titleConflict,
			urlConflict,
			{ ...titleConflict, itemId: "done", resolution: "keep_local" as const },
			conflict({ itemId: "locked", allowedResolutions: ["keep_remote"] }),
			suggestion,
		];
		expect([
			bulkActionCount(items, "accept_all_suggested"),
			bulkActionCount(items, "resolve_conflicts_keep_local"),
			bulkActionCount(items, "resolve_conflicts_keep_remote"),
			bulkActionCount(items, "resolve_title_conflicts_keep_local"),
		]).toEqual([1, 2, 3, 1]);
	});

	it("compares the sides with each other where they never agreed", () => {
		expect([
			isChangedField(urlConflict, "local", "url"),
			isChangedField(urlConflict, "remote", "url"),
			isChangedField(urlConflict, "local", "title"),
			isChangedField({ ...urlConflict, remoteState: null }, "local", "url"),
		]).toEqual([true, true, false, false]);
	});

	it("nests a tier below its own folders and names the rest of the path", () => {
		const rows = mergePlanRows(
			[
				item({ itemId: "leaf", tier: "suggested", mergedParentItemId: "mid" }),
				item({ itemId: "top", tier: "suggested", nodeType: "folder" }),
				item({ itemId: "mid", nodeType: "folder", mergedParentItemId: "top" }),
			],
			"suggested",
		);
		expect(rows.map((row) => [row.item.itemId, row.depth, row.path])).toEqual([
			["top", 0, []],
			["leaf", 1, ["top", "mid"]],
		]);
	});

	it("still lists the folders of a move cycle, each once", () => {
		const rows = mergePlanRows(
			[
				item({ itemId: "a", tier: "hard_conflict", mergedParentItemId: "b" }),
				item({ itemId: "b", tier: "hard_conflict", mergedParentItemId: "a" }),
			],
			"hard_conflict",
		);
		expect(rows.map((row) => row.item.itemId).sort()).toEqual(["a", "b"]);
	});

	it("reads in Chinese too", () => {
		const { t } = createI18n(() => ClientLocale.ZhCn);
		expect(evidenceLabel("title_similarity:0.84", t)).toBe("标题相似：84%");
		expect(syncErrorLabel(new Error("plan_expired: late"), t)).toBe(
			"plan_expired: late",
		);
		expect(
			syncErrorLabel(
				Object.assign(new Error("late"), { code: "plan_expired" }),
				t,
			),
		).toBe("此预览已过期，请重新预览。");
	});
});

describe("a preview left on screen by a closed host", () => {
	const keptPreview = async (area: StorageArea) => {
		const key = (await area.keys()).find((name) => name.includes("preview"));
		return key && JSON.stringify(await area.getJson(key));
	};
	const left = async () => {
		const area = createMemoryStorageArea();
		await openPreview(syncClient(), { viewSession: area });
		await waitFor(async () => expect(await keptPreview(area)).toBeTruthy());
		const copy = await leftIn(area);
		cleanup();
		return { path: undefined, viewSession: copy };
	};

	it("comes back once checked, without applying it", async () => {
		const reopenPreview = vi.fn(async () => planOf([]));
		const client = { ...syncClient(), reopenPreview };
		const host = await left();
		const { panel, app } = await open(client, host);
		await within(panel).findByRole("region", { name: "Merge preview" });
		expect(reopenPreview).toHaveBeenCalledExactlyOnceWith({
			planId: "plan-1",
			binding: expect.objectContaining({
				id: "binding-1",
				localAnchorExternalId: "1",
			}),
		});
		expect(client.preview).not.toHaveBeenCalled();
		expect(client.applyAndAck).not.toHaveBeenCalled();
		expect(await keptPreview(host.viewSession)).toContain("plan-1");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("says once that it no longer holds, and makes way for a new one", async () => {
		const client = { ...syncClient(), reopenPreview: vi.fn(async () => null) };
		const host = await left();
		const { panel } = await open(client, host);
		await within(panel).findByText(/previous preview could not be verified/);
		expect(await keptPreview(host.viewSession)).toBeUndefined();
		fireEvent.click(await enabledButton(panel, "Preview merge"));
		await within(panel).findByRole("region", { name: "Merge preview" });
		expect(
			within(panel).queryByText(/previous preview could not be verified/),
		).toBeNull();
		await waitFor(async () =>
			expect(await keptPreview(host.viewSession)).toContain("plan-1"),
		);
	});
});
