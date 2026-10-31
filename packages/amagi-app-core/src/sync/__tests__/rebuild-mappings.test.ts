import { describe, expect, it, vi } from "vitest";

import {
	type BookmarkTreeAccess,
	type BookmarkTreeSnapshot,
	createMemorySyncStorage,
	type RebuildMappingsRequest,
	rebuildPeerMappings,
	SyncDomainError,
	SyncErrorCode,
	type SyncLibraryView,
	type SyncProfileView,
	type SyncState,
} from "../index";

const tree: BookmarkTreeSnapshot = {
	rootId: "0",
	nodes: [
		{
			clientExternalId: "1",
			parentClientExternalId: "0",
			nodeType: "folder",
			title: "Bookmarks Bar",
			url: null,
			index: 0,
		},
		{
			clientExternalId: "10",
			parentClientExternalId: "1",
			nodeType: "folder",
			title: " Development ",
			url: null,
			index: 0,
		},
		{
			clientExternalId: "11",
			parentClientExternalId: "10",
			nodeType: "bookmark",
			title: "Rust",
			url: " https://www.rust-lang.org/ ",
			index: 0,
		},
	],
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
	id: "client-1",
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

const summary = {
	preservedMappings: 1,
	createdMappings: 1,
	prunedMappings: 1,
	unmatchedServerNodes: 2,
	unmatchedLocalNodes: 1,
};

const syncLibraries: SyncLibraryView[] = [
	{
		id: "vault",
		name: "Vault",
		kind: "vault",
		projection: "excluded",
		currentRevisionClock: 1,
	},
	{
		id: "library-1",
		name: "Daily",
		kind: "normal",
		projection: "include",
		currentRevisionClock: 14,
	},
];

function setup(
	initialState: Partial<SyncState> = {},
	libraries = syncLibraries,
) {
	const requests: RebuildMappingsRequest[] = [];
	const registerPeer = vi.fn(async () => ({
		spoke: {
			id: "device-1",
			clientApp: "amagi-extension",
			spokeName: "Mac",
			spokeType: "desktop",
			platform: "macos",
			trustLevel: "standard",
			lastSeenAt: null,
		},
		peer,
		defaultProfile: profile,
	}));
	const applyOperations = vi.fn(async () => ({ localCreatedMappings: [] }));
	const bookmarkTree: BookmarkTreeAccess = {
		constrainSelection: (selection) => selection,
		readTree: async () => structuredClone(tree),
		readSubtree: async () => ({ nodes: [] }),
		applyOperations,
	};
	const storage = createMemorySyncStorage(initialState);
	return {
		requests,
		registerPeer,
		applyOperations,
		storage,
		run: (dryRun?: boolean) =>
			rebuildPeerMappings({
				bookmarkTree,
				storage,
				registration: {
					capabilities: {},
					localStoreKey: "browser-bookmarks",
					installationId: "ext-1",
				},
				api: {
					registerPeer,
					listSyncBindings: async () => ({ bindings: [] }),
					startSession: async () => ({
						peer,
						selectedProfile: profile,

						libraries,

						serverTime: "2026-12-01T00:00:00Z",
					}),
					rebuildMappings: async (request) => {
						requests.push(request);
						return {
							peerId: "client-1",
							libraryId: "library-1",
							profileId: "profile-1",
							currentClock: 14,
							dryRun: request.dryRun ?? false,
							summary,
							mappings: [
								{
									peerId: "client-1",
									serverNodeId: "server-dev",
									clientExternalId: "10",
								},
								{
									peerId: "client-1",
									serverNodeId: "server-rust",
									clientExternalId: "11",
								},
							],
						};
					},
				},
				dryRun,
				now: () => Temporal.Instant.from("2026-12-01T00:00:00Z"),
			}),
	};
}

const brokenState: Partial<SyncState> = {
	spokeId: "device-1",
	peerId: "client-1",

	pendingPlans: {
		previewed: {
			planId: "plan-1",
			localAnchorExternalId: "1",
			localNodesDigest: "sha256:test",
			automatic: false,
			serverApplied: false,
			createdMappings: [],
		},
		interrupted: {
			planId: "plan-2",
			localAnchorExternalId: "10",
			localNodesDigest: "sha256:test",
			automatic: false,
			serverApplied: true,
			createdMappings: [],
		},
	},
	lastSyncStatus: {
		state: "synced",
		libraryId: "library-1",
		updatedAt: "2026-11-30T00:00:00Z",
		message: "sync completed successfully",
	},
};

describe("rebuildPeerMappings", () => {
	it("sends the local tree with folder paths and leaves the state alone on a dry run", async () => {
		const harness = setup(brokenState);
		const before = await harness.storage.loadState();

		await expect(harness.run(true)).resolves.toEqual({
			dryRun: true,
			libraryId: "library-1",
			libraryName: "Daily",
			currentClock: 14,
			summary,
		});
		expect(harness.requests).toEqual([
			{
				peerId: "client-1",
				libraryId: "library-1",
				profileId: "profile-1",
				dryRun: true,
				localNodes: [
					{
						clientExternalId: "1",
						parentClientExternalId: null,
						nodeType: "folder",
						title: "Bookmarks Bar",
						url: null,
						folderPath: "Bookmarks Bar",
					},
					{
						clientExternalId: "10",
						parentClientExternalId: "1",
						nodeType: "folder",
						title: "Development",
						url: null,
						folderPath: "Bookmarks Bar/Development",
					},
					{
						clientExternalId: "11",
						parentClientExternalId: "10",
						nodeType: "bookmark",
						title: "Rust",
						url: "https://www.rust-lang.org/",
						folderPath: "Bookmarks Bar/Development",
					},
				],
			},
		]);
		expect(harness.registerPeer).not.toHaveBeenCalled();
		expect(await harness.storage.loadState()).toEqual(before);
	});

	it("drops previews of the old mappings, keeps what the cloud applied, and never writes bookmarks", async () => {
		const harness = setup(brokenState);

		await expect(harness.run()).resolves.toMatchObject({ dryRun: false });
		expect(harness.requests[0]?.dryRun).toBe(false);
		const state = await harness.storage.loadState();
		expect(Object.keys(state.pendingPlans)).toEqual(["interrupted"]);
		expect(state.lastSyncStatus?.state).toBe("idle");
		expect(harness.applyOperations).not.toHaveBeenCalled();
	});

	it("registers a browser that lost its state first", async () => {
		const harness = setup();
		await harness.run();
		expect(harness.registerPeer).toHaveBeenCalledOnce();
		expect(harness.requests[0]?.peerId).toBe("client-1");
		expect((await harness.storage.loadState()).peerId).toBe("client-1");
	});

	it("rejects a rebuild before reading bookmarks when no library is included", async () => {
		const harness = setup(brokenState, []);
		const error = await harness.run().catch((reason: unknown) => reason);
		expect(error).toBeInstanceOf(SyncDomainError);
		expect(error).toMatchObject({
			code: SyncErrorCode.NoIncludedLibrary,
		});
		expect(harness.requests).toEqual([]);
	});
});
