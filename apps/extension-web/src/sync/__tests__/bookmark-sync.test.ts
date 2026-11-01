import {
	createCryptoServiceForStd,
	ensureCrypto,
} from "@ethaxon/amagi-app-core/crypto";
import { createMemoryStorageArea } from "@ethaxon/amagi-app-core/storage";
import {
	applyAndAckSyncPlan,
	bindLocalPeer,
	createMemorySyncStorage,
	deleteSyncBinding,
	type LocalSyncDependencies,
	listSyncBindings,
	previewLocalSyncPlan,
	reopenLocalSyncPlan,
	runScheduledSync,
	type SyncAckPlanRequest,
	SyncApiError,
	type SyncApplyResponse,
	SyncErrorCode,
	type SyncMergePlanResponse,
	type SyncPeerBindingView,
	type SyncProfileView,
	SyncSessionCache,
	type SyncState,
	upsertSyncBinding,
} from "@ethaxon/amagi-app-core/sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	bookmark,
	FakeBookmarks,
	folder,
} from "../../bookmarks/__tests__/fake-bookmarks.fixture";
import { createBookmarkTreeAccessForWebExtension } from "../../bookmarks/tree-access";
import { previewBookmarkUrls } from "../../bookmarks/url-projection";

const binding: SyncPeerBindingView = {
	id: "binding-1",
	peerId: "peer-1",
	libraryId: "library-1",
	profileId: null,
	remoteSubtreeRootId: "root",
	localAnchorExternalId: "1",
	localAnchorTitle: "Bar",
	direction: "bidirectional",
	enabled: true,
	baseClock: 0,
	lastSyncedAt: null,
};

const plan: SyncMergePlanResponse = {
	planId: "plan-1",
	bindingId: "binding-1",
	libraryId: "library-1",
	profileId: "profile-1",
	direction: "bidirectional",
	status: "ready",
	baseClock: 0,
	remoteClock: 42,
	isInitialReconcile: true,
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
		localCreates: 0,
		localUpdates: 0,
		localMoves: 0,
		localDeletes: 0,
	},
	wrapperRootSuggestion: null,
	items: [],
};

const profile: SyncProfileView = {
	id: "profile-1",
	name: "Default",
	mode: "manual",
	scheduleIntervalMinutes: null,
	defaultDirection: "bidirectional",
	conflictPolicy: "manual",
	enabled: true,
	rules: [],
};

const peer = {
	id: "peer-1",
	spokeId: "device-1",
	browserFamily: "chrome",
	hostProfileName: "Default",
	metadata: {
		declaredBrowser: null,
		profileLabel: null,
		deviceLabel: null,
		notes: null,
	},
	localStoreKey: "browser-bookmarks",
	installationId: "ext-1",
	capabilities: {},
	lastSeenAt: null,
};

const applied: SyncApplyResponse = {
	applied: true,
	planId: "plan-1",
	bindingId: "binding-1",
	newClock: 45,
	updatedLocalAnchorExternalId: null,
	serverCreatedMappings: [
		{
			peerId: "peer-1",
			serverNodeId: "s10",
			clientExternalId: "10",
		},
	],
	reconciledMappings: [],
	localApplyOps: [
		{
			opId: "op:1",
			kind: "create",
			phase: 1,
			serverNodeId: "new",
			clientExternalId: null,
			parentServerNodeId: "s10",
			parentClientExternalId: null,
			nodeType: "bookmark",
			title: "New",
			url: "https://new.example/",
			targetIndex: 0,
		},
	],
};

function setup(
	options: { state?: Partial<SyncState>; applied?: SyncApplyResponse } = {},
) {
	const fake = new FakeBookmarks([
		folder("1", "Bar", [folder("10", "Dev"), bookmark("11")]),
		folder("2", "Other", [bookmark("20")]),
	]);
	const api = {
		registerPeer: vi.fn(async () => ({
			spoke: {
				id: "device-1",
				clientApp: "amagi-extension",
				spokeName: "Mac",
				spokeType: "desktop",
				platform: "macos",
				trustLevel: "trusted",
				lastSeenAt: null,
			},
			peer,
			defaultProfile: profile,
		})),
		startSession: vi.fn(async (_request: { peerId: string }) => ({
			peer,
			selectedProfile: profile,

			// A link names its library, so none has to be included here.
			libraries: [],

			serverTime: "2026-12-01T00:00:00Z",
		})),
		listSyncBindings: vi.fn(async () => ({ bindings: [binding] })),
		upsertSyncBinding: vi.fn(async () => binding),
		deleteSyncBinding: vi.fn(async () => ({
			deleted: true,
			id: "binding-1",
		})),
		previewSummary: vi.fn(
			async ({ prepareIfReady }: { prepareIfReady: boolean }) => ({
				plannedChanges: 1,
				openConflicts: 0,
				planId: prepareIfReady ? plan.planId : null,
			}),
		),
		previewSyncPlan: vi.fn(
			async (
				_request: import("@ethaxon/amagi-app-core/sync").SyncPreviewRequest,
			) => plan,
		),
		getSyncPlan: vi.fn(async () => plan),
		resolveSyncPlan: vi.fn(async () => plan),
		applySyncPlan: vi.fn(async () => options.applied ?? applied),
		ackSyncPlan: vi.fn(
			async (_options: { planId: string; request: SyncAckPlanRequest }) => ({
				acked: true,
				baseClock: 45,
				cursor: {
					peerId: "peer-1",
					libraryId: "library-1",
					lastAppliedClock: 45,
					lastSyncAt: null,
				},
			}),
		),
	} satisfies LocalSyncDependencies["api"];
	const storage = createMemorySyncStorage(options.state);
	const area = createMemoryStorageArea();
	const sync = {
		crypto: createCryptoServiceForStd(),
		api,
		bookmarkTree: createBookmarkTreeAccessForWebExtension({
			storage: area,
			browser: fake.browser,
		}),
		storage,
		registration: {
			capabilities: { canReadBookmarks: true, canWriteBookmarks: true },
			localStoreKey: "browser-bookmarks",
			installationId: "ext-1",
		},
	} satisfies LocalSyncDependencies;
	return { api, fake, storage, sync, area };
}

describe("sync bindings", () => {
	it("attaches an existing peer before the first session and reuses it afterwards", async () => {
		const { api, storage, sync } = setup();
		expect(await bindLocalPeer({ ...sync, existingPeerId: peer.id })).toBe(
			peer.id,
		);
		expect(api.registerPeer).toHaveBeenCalledWith(
			expect.objectContaining({
				peer: expect.objectContaining({
					existingPeerId: peer.id,
					localStoreKey: "browser-bookmarks",
				}),
			}),
		);
		expect((await storage.loadState()).peerId).toBe(peer.id);
		await listSyncBindings(sync);
		expect(api.registerPeer).toHaveBeenCalledTimes(1);
	});
	it("registers the local peer once and reuses its ID for binding requests", async () => {
		const { api, sync } = setup();
		expect(await listSyncBindings({ ...sync, libraryId: "library-1" })).toEqual(
			[binding],
		);
		await upsertSyncBinding({
			...sync,
			binding: {
				libraryId: "library-1",
				localAnchorExternalId: "1",
				localAnchorTitle: "Bar",
			},
		});
		expect(api.registerPeer).toHaveBeenCalledTimes(1);
		// Registration's default is not a user preference. Match the peer on each session.
		expect(api.startSession).toHaveBeenLastCalledWith({
			peerId: peer.id,
			preferredProfileId: null,
		});
		expect(api.listSyncBindings).toHaveBeenCalledWith({
			peerId: "peer-1",
			libraryId: "library-1",
		});
		expect(api.upsertSyncBinding).toHaveBeenCalledWith({
			peerId: "peer-1",
			libraryId: "library-1",
			localAnchorExternalId: "1",
			localAnchorTitle: "Bar",
		});
	});

	it("discards a deleted binding’s pending plan", async () => {
		const { storage, sync } = setup();
		await previewLocalSyncPlan({ ...sync, binding });
		await deleteSyncBinding({ ...sync, bindingId: "binding-1" });
		expect((await storage.loadState()).pendingPlans).toEqual({});
	});
});

describe("sync session", () => {
	it("registers again when the server no longer knows this browser", async () => {
		const { api, storage, sync } = setup({
			state: {
				peerId: "stale-peer",
			},
		});
		api.startSession.mockRejectedValueOnce(
			new SyncApiError({
				status: 404,
				code: "peer_not_found",
				message: "sync peer was not found",
			}),
		);
		await listSyncBindings(sync);
		expect(
			api.startSession.mock.calls.map(([request]) => request.peerId),
		).toEqual(["stale-peer", "peer-1"]);
		expect(api.registerPeer).toHaveBeenCalledOnce();
		const state = await storage.loadState();
		expect(state.peerId).toBe("peer-1");
	});

	it("persists the spoke ID returned by the sync session", async () => {
		const { api, storage, sync } = setup({
			state: { peerId: "peer-1" },
		});
		await listSyncBindings(sync);
		expect(api.registerPeer).not.toHaveBeenCalled();
		expect(await storage.loadState()).toMatchObject({
			spokeId: "device-1",
		});
	});

	it("reuses a cached session across back-to-back calls and reopens on expiry or stale peer", async () => {
		let nowMs = 1_000;
		const sessionCache = new SyncSessionCache({
			ttlMs: 30_000,
			now: () => nowMs,
		});
		const { api, sync } = setup();
		const cachedSync = { ...sync, sessionCache };

		await listSyncBindings(cachedSync);
		await upsertSyncBinding({
			...cachedSync,
			binding: {
				libraryId: "library-1",
				localAnchorExternalId: "1",
				localAnchorTitle: "Bar",
			},
		});
		await previewLocalSyncPlan({ ...cachedSync, binding });
		expect(api.startSession).toHaveBeenCalledTimes(1);

		// A stale cached peer error automatically invalidates and re-opens.
		api.listSyncBindings.mockRejectedValueOnce(
			new SyncApiError({
				status: 404,
				code: "peer_not_found",
				message: "unknown sync peer",
			}),
		);
		await listSyncBindings(cachedSync);
		expect(api.startSession).toHaveBeenCalledTimes(2);

		// TTL expiry re-opens cleanly.
		nowMs += 31_000;
		await listSyncBindings(cachedSync);
		expect(api.startSession).toHaveBeenCalledTimes(3);
	});
});

describe("scheduled merge policy", () => {
	const preset = {
		binding,
		directionOverride: binding.direction,
		selection: {
			excludePaths: ["/work"],
			excludeTitles: [],
			replaceDestination: false,
		},
	};
	it("sends the same protected root to manual and automatic preview and waits on conflicts", async () => {
		const { api, sync } = setup();
		const whole = {
			...preset,
			binding: { ...binding, localAnchorExternalId: "0" },
		};
		api.previewSummary.mockResolvedValueOnce({
			plannedChanges: 1,
			openConflicts: 1,
			planId: null,
		});
		await runScheduledSync({ sync, preset: whole, autoApply: true });
		await previewLocalSyncPlan({ ...sync, ...whole });
		const request = api.previewSyncPlan.mock.calls[0]?.[0];
		expect(request?.selection).toMatchObject({
			fixedNodeIds: ["1", "2"],
			lockedParentIds: ["0"],
			excludePaths: ["/work"],
		});
		expect(api.previewSummary).toHaveBeenCalledWith({
			request,
			prepareIfReady: true,
		});
		expect(api.applySyncPlan).not.toHaveBeenCalled();
	});
	it("only reports counts when automatic application is disabled", async () => {
		const { api, sync, storage } = setup();
		api.previewSummary.mockResolvedValueOnce({
			plannedChanges: 3,
			openConflicts: 0,
			planId: plan.planId,
		});
		await expect(
			runScheduledSync({ sync, preset, autoApply: false }),
		).resolves.toEqual({
			plannedChanges: 3,
			openConflicts: 0,
		});
		expect(api.previewSummary).toHaveBeenCalledWith(
			expect.objectContaining({ prepareIfReady: false }),
		);
		expect(api.applySyncPlan).not.toHaveBeenCalled();
		expect((await storage.loadState()).pendingPlans).toEqual({});
	});
	it("compares the saved scope without replacing a manual draft", async () => {
		const { api, sync, storage } = setup();
		await previewLocalSyncPlan({ ...sync, ...preset });
		const pending = (await storage.loadState()).pendingPlans;
		await runScheduledSync({ sync, preset, autoApply: true });
		expect(api.previewSummary).toHaveBeenCalledWith({
			request: api.previewSyncPlan.mock.calls[0]?.[0],
			prepareIfReady: false,
		});
		expect((await storage.loadState()).pendingPlans).toEqual(pending);
		expect(api.applySyncPlan).not.toHaveBeenCalled();
	});
	it("applies the exact plan computed for the alarm without a second preview", async () => {
		const { api, sync } = setup();
		await runScheduledSync({ sync, preset, autoApply: true });
		expect(api.previewSummary).toHaveBeenCalledOnce();
		expect(api.previewSyncPlan).not.toHaveBeenCalled();
		expect(api.applySyncPlan).toHaveBeenCalledWith({
			planId: plan.planId,
			request: { confirm: true },
		});
		expect(api.ackSyncPlan).toHaveBeenCalledOnce();
	});
	it("resumes an automatic write after a lost acknowledgement before scanning again", async () => {
		const { api, sync, storage, fake } = setup();
		api.ackSyncPlan.mockRejectedValueOnce(new Error("offline"));
		const run = () => runScheduledSync({ sync, preset, autoApply: true });
		await expect(run()).rejects.toThrow("offline");
		expect((await storage.loadState()).pendingPlans[binding.id]).toMatchObject({
			automatic: true,
			serverApplied: true,
		});
		api.getSyncPlan.mockResolvedValueOnce({ ...plan, status: "applied" });
		await run();
		expect(api.previewSummary).toHaveBeenLastCalledWith(
			expect.objectContaining({ prepareIfReady: false }),
		);
		expect(api.ackSyncPlan).toHaveBeenCalledTimes(2);
		expect(fake.outline("1")).toBe("Dev[New],11");
		expect((await storage.loadState()).pendingPlans).toEqual({});
	});
	it("returns both counts and never commits an unresolved preview", async () => {
		const { api, sync, storage } = setup();
		api.previewSummary.mockResolvedValue({
			plannedChanges: 5,
			openConflicts: 1,
			planId: null,
		});
		await expect(
			runScheduledSync({ sync, preset, autoApply: true }),
		).resolves.toEqual({ plannedChanges: 5, openConflicts: 1 });
		expect(api.applySyncPlan).not.toHaveBeenCalled();
		expect((await storage.loadState()).pendingPlans).toEqual({});
	});
});

describe("native bookmark URL round trips", () => {
	afterEach(() => vi.unstubAllEnvs());

	it("annotates local writes only, keeping the received plan intact", () => {
		const input: SyncMergePlanResponse = {
			...plan,
			items: [
				"about:example",
				"about:blank#section",
				"about:srcdoc",
				"chrome://example/",
			].map((mergedUrl) => ({
				itemId: mergedUrl,
				tier: "auto_resolved",
				action: "pull_create",
				nodeType: "bookmark",
				conflictKind: null,
				serverNodeId: null,
				clientExternalId: null,
				mergedParentItemId: null,
				mergedTitle: "Page",
				mergedUrl,
				confidence: 1,
				matchReason: null,
				evidence: [],
				baseState: null,
				localState: null,
				remoteState: null,
				resolution: null,
				allowedResolutions: [],
			})),
		};
		vi.stubEnv("BROWSER", "firefox");
		expect(previewBookmarkUrls(input)).toEqual(input);
		vi.stubEnv("BROWSER", "chrome");
		expect(previewBookmarkUrls({ ...input, direction: "push" }).items).toEqual(
			input.items,
		);
		expect(
			previewBookmarkUrls(input).items.map((item) => item.projectedLocalUrl),
		).toEqual(["chrome://example/", undefined, undefined, undefined]);
		expect(input.items[0]).not.toHaveProperty("projectedLocalUrl");
	});

	it("only decodes a serialized HTTP URL on the node the extension wrote", async () => {
		vi.stubEnv("BROWSER", "firefox");
		const original = "https://EXAMPLE.test:443";
		const native = "https://example.test/";
		const { api, fake, sync } = setup({
			applied: {
				...applied,
				localApplyOps: [{ ...applied.localApplyOps[0], url: original }],
			},
		});
		const create = fake.create.bind(fake);
		vi.spyOn(fake, "create").mockImplementation((details) =>
			create({ ...details, url: new URL(details.url ?? "").href }),
		);
		await fake.update("11", { url: native });
		await previewLocalSyncPlan({ ...sync, binding });
		await applyAndAckSyncPlan({ ...sync, binding, planId: plan.planId });
		expect(
			api.ackSyncPlan.mock.calls[0][0].request.finalLocalNodes.map(
				(node) => node.url,
			),
		).toEqual([null, original, native]);
		await previewLocalSyncPlan({ ...sync, binding });
		expect(api.previewSyncPlan.mock.calls.at(-1)?.[0].localNodes[1].url).toBe(
			original,
		);
	});

	it("acknowledges the original URL after a retry and keeps native edits distinct", async () => {
		vi.stubEnv("BROWSER", "chrome");
		const original = "about:EXAMPLE/path?q=1#section";
		const native = "chrome://example/path?q=1#section";
		const { api, fake, sync, area } = setup({
			applied: {
				...applied,
				localApplyOps: [
					{ ...applied.localApplyOps[0], url: original },
					{
						...applied.localApplyOps[0],
						opId: "op:2",
						kind: "update",
						serverNodeId: "other",
						clientExternalId: "11",
						url: native,
					},
				],
			},
		});
		const create = fake.create.bind(fake);
		const write = vi.spyOn(fake, "create").mockImplementation((details) =>
			create({
				...details,
				url: details.url === original ? native : details.url,
			}),
		);
		await fake.update("11", { url: native });
		await previewLocalSyncPlan({ ...sync, binding });
		api.ackSyncPlan.mockRejectedValueOnce(new Error("offline"));
		const apply = () =>
			applyAndAckSyncPlan({ ...sync, binding, planId: plan.planId });
		fake.failOn = "update 11";
		await expect(apply()).rejects.toThrow("browser refused");
		expect(api.ackSyncPlan).not.toHaveBeenCalled();
		fake.failOn = null;
		await expect(apply()).rejects.toThrow("offline");
		sync.bookmarkTree = createBookmarkTreeAccessForWebExtension({
			browser: fake.browser,
			storage: area,
		});
		await apply();
		expect(write).toHaveBeenCalledTimes(1);
		for (const [call] of api.ackSyncPlan.mock.calls) {
			expect(call.request.finalLocalNodes.map((node) => node.url)).toEqual([
				null,
				original,
				native,
			]);
		}
		const read = async (scope = binding) =>
			(await sync.bookmarkTree.readSubtree(scope)).nodes[1];
		expect((await read({ ...binding, id: "other" })).url).toBe(native);
		expect((await read({ ...binding, remoteSubtreeRootId: "other" })).url).toBe(
			native,
		);
		const rebuilt = await sync.bookmarkTree.readTree({
			bindings: [binding],
		});
		expect(
			rebuilt.nodes.find((node) => node.clientExternalId === "900")?.url,
		).toBe(original);
		await fake.update("900", { title: "Renamed" });
		await previewLocalSyncPlan({ ...sync, binding });
		expect(
			api.previewSyncPlan.mock.calls.at(-1)?.[0].localNodes[1],
		).toMatchObject({ title: "Renamed", url: original });
		await fake.update("900", { url: "https://edited.example/" });
		expect((await read()).url).toBe("https://edited.example/");
		await fake.update("900", { url: native });
		expect((await read()).url).toBe(native);
	});

	it("restores only a verified rewrite of the same bookmark after an update", async () => {
		vi.stubEnv("BROWSER", "chrome");
		const { fake, sync } = setup();
		const update = fake.update.bind(fake);
		const write = vi
			.spyOn(fake, "update")
			.mockImplementation(async (id, changes) => {
				const node = await update(id, {
					...changes,
					url: "chrome://example/?q=1",
				});
				node.dateAdded = 1;
				return node;
			});
		const apply = (url: string) =>
			sync.bookmarkTree.applyOperations({
				binding,
				ops: [
					{
						...applied.localApplyOps[0],
						kind: "update",
						clientExternalId: "11",
						url,
					},
				],
			});
		const read = async () =>
			(await sync.bookmarkTree.readSubtree(binding)).nodes[1].url;
		await apply("about:other");
		expect(await read()).toBe("chrome://example/?q=1");
		await apply("about:example?q=1");
		expect(await read()).toBe("about:example?q=1");
		write.mockRestore();
		const reused = await fake.update("11", {});
		reused.dateAdded = 2;
		expect(await read()).toBe("chrome://example/?q=1");
	});
});

describe("merge plans", () => {
	it("previews only the linked folder", async () => {
		const { api, sync } = setup();
		await previewLocalSyncPlan({ ...sync, binding, directionOverride: "pull" });
		expect(api.previewSyncPlan).toHaveBeenCalledWith({
			expectedScope: {
				peerId: peer.id,
				remoteSubtreeRootId: binding.remoteSubtreeRootId,
			},
			localSnapshotComplete: true,
			selection: {
				excludePaths: [],
				excludeTitles: [],
				replaceDestination: false,
				excludeNodeTypes: ["separator"],
			},
			bindingId: "binding-1",
			profileId: "profile-1",
			directionOverride: "pull",
			localAnchorExternalId: "1",
			localNodes: [
				expect.objectContaining({ clientExternalId: "10", index: 0 }),
				expect.objectContaining({ clientExternalId: "11", index: 1 }),
			],
		});
	});

	it("applies in the cloud, then here, and acknowledges the outcome", async () => {
		const { api, fake, storage, sync } = setup();
		await previewLocalSyncPlan({ ...sync, binding });
		const result = await applyAndAckSyncPlan({
			...sync,
			planId: "plan-1",
			binding,
			now: () => Temporal.Instant.from("2026-12-01T00:00:00Z"),
		});
		expect(fake.outline("1")).toBe("Dev[New],11");
		expect(api.applySyncPlan).toHaveBeenCalledWith({
			planId: "plan-1",
			request: { confirm: true },
		});
		expect(api.ackSyncPlan).toHaveBeenCalledWith({
			planId: "plan-1",
			request: {
				appliedClock: 45,
				localCreatedMappings: [
					{ serverNodeId: "new", clientExternalId: "900" },
				],
				finalLocalNodes: [
					expect.objectContaining({ clientExternalId: "10" }),
					expect.objectContaining({
						clientExternalId: "900",
						parentClientExternalId: "10",
					}),
					expect.objectContaining({ clientExternalId: "11" }),
				],
			},
		});
		expect(result).toEqual({
			planId: "plan-1",
			bindingId: "binding-1",
			baseClock: 45,
			localAnchorExternalId: "1",
			localChanges: 1,
		});
		const state = await storage.loadState();
		expect(state.pendingPlans).toEqual({});
		expect(state.lastSyncStatus).toEqual({
			state: "synced",
			libraryId: "library-1",
			updatedAt: "2026-12-01T00:00:00.000Z",
			message: "sync completed successfully",
		});
	});

	it("acknowledges the inner folder after the link moved to it", async () => {
		const { api, sync } = setup({
			applied: {
				...applied,
				updatedLocalAnchorExternalId: "10",
				localApplyOps: [],
			},
		});
		await previewLocalSyncPlan({ ...sync, binding });
		const result = await applyAndAckSyncPlan({
			...sync,
			planId: "plan-1",
			binding,
		});
		expect(result.localAnchorExternalId).toBe("10");
		expect(api.ackSyncPlan.mock.calls[0]?.[0].request.finalLocalNodes).toEqual(
			[],
		);
	});

	it("refuses the whole write before any change if the plan contains an unsupported node", async () => {
		const [create] = applied.localApplyOps;
		const { api, fake, sync } = setup({
			applied: {
				...applied,
				localApplyOps: [
					create,
					{
						...create,
						opId: "op:line",
						serverNodeId: "line",
						nodeType: "separator",
						url: null,
						title: "",
						targetIndex: 1,
					},
				],
			},
		});
		await previewLocalSyncPlan({ ...sync, binding });
		await expect(
			applyAndAckSyncPlan({ ...sync, planId: plan.planId, binding }),
		).rejects.toMatchObject({ code: SyncErrorCode.InvalidLocalPlan });
		expect(fake.calls).toEqual([]);
		expect(api.ackSyncPlan).not.toHaveBeenCalled();
	});

	it("reopens a current preview without applying it and rejects either side changing", async () => {
		const { api, fake, sync } = setup();
		await previewLocalSyncPlan({ ...sync, binding });
		let clock = plan.remoteClock;
		const options = {
			...sync,
			binding,
			planId: plan.planId,
			api: {
				...api,
				startSession: async (request: { peerId: string }) => ({
					...(await api.startSession(request)),
					libraries: [
						{
							id: binding.libraryId,
							name: "Library",
							kind: "normal",
							projection: "include",
							currentRevisionClock: clock,
						},
					],
				}),
			},
		};
		const current = {
			...plan,
			expiresAt: Temporal.Now.instant().add({ minutes: 5 }).toString(),
		};
		api.getSyncPlan.mockResolvedValue(current);
		expect(await reopenLocalSyncPlan(options)).toEqual(current);
		clock++;
		expect(await reopenLocalSyncPlan(options)).toBeNull();
		clock--;
		await fake.update("11", { title: "Changed" });
		expect(await reopenLocalSyncPlan(options)).toBeNull();
		expect(api.applySyncPlan).not.toHaveBeenCalled();
	});

	it("applies nothing when the bookmarks changed after the preview", async () => {
		const { api, fake, sync } = setup();
		await previewLocalSyncPlan({ ...sync, binding });
		await fake.update("11", { title: "Renamed meanwhile" });
		await expect(
			applyAndAckSyncPlan({ ...sync, planId: "plan-1", binding }),
		).rejects.toMatchObject({ code: SyncErrorCode.LocalTreeChanged });
		expect(api.applySyncPlan).not.toHaveBeenCalled();
	});

	it("does not apply a plan this browser did not preview", async () => {
		const { api, sync } = setup();
		await expect(
			applyAndAckSyncPlan({ ...sync, planId: "plan-1", binding }),
		).rejects.toMatchObject({ code: SyncErrorCode.LocalTreeChanged });
		expect(api.applySyncPlan).not.toHaveBeenCalled();
	});

	it("finishes an interrupted apply without creating anything twice", async () => {
		const first = applied.localApplyOps[0];
		const { api, fake, storage, sync } = setup({
			applied: {
				...applied,
				localApplyOps: [
					first,
					{
						...first,
						opId: "op:2",
						serverNodeId: "second",
						title: "Second",
						targetIndex: 1,
					},
				],
			},
		});
		await previewLocalSyncPlan({ ...sync, binding });
		fake.failOn = "create Second";
		const apply = () =>
			applyAndAckSyncPlan({ ...sync, planId: "plan-1", binding });
		await expect(apply()).rejects.toMatchObject({
			code: SyncErrorCode.LocalApplyIncomplete,
		});
		expect(api.ackSyncPlan).not.toHaveBeenCalled();
		expect((await storage.loadState()).pendingPlans["binding-1"]).toMatchObject(
			{ planId: "plan-1", serverApplied: true },
		);

		fake.failOn = null;
		// Acknowledging can fail too, after everything here was done.
		api.ackSyncPlan.mockRejectedValueOnce(new Error("offline"));
		await expect(apply()).rejects.toThrow("offline");
		await apply();
		expect(fake.outline("1")).toBe("Dev[New,Second],11");
		expect(
			api.ackSyncPlan.mock.calls.at(-1)?.[0].request.localCreatedMappings,
		).toEqual([
			{ serverNodeId: "new", clientExternalId: "900" },
			{ serverNodeId: "second", clientExternalId: "901" },
		]);
	});

	it("checks the saved SHA-256 digest without retaining the local tree", async ({
		onTestFinished,
	}) => {
		const getRandomValues = globalThis.crypto.getRandomValues.bind(
			globalThis.crypto,
		);
		vi.stubGlobal("crypto", { getRandomValues });
		onTestFinished(() => {
			vi.unstubAllGlobals();
		});
		await ensureCrypto();
		const { storage, sync } = setup();
		await previewLocalSyncPlan({ ...sync, binding });
		const pending = (await storage.loadState()).pendingPlans["binding-1"];
		expect(pending?.localNodesDigest).toMatch(/^sha256:[0-9a-f]{64}$/u);
		expect(pending).not.toHaveProperty("localNodes");

		await expect(
			applyAndAckSyncPlan({ ...sync, planId: "plan-1", binding }),
		).resolves.toMatchObject({ planId: "plan-1", baseClock: 45 });
	});
});
