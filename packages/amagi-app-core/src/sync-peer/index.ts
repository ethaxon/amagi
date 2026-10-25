import type { MatchedSyncProfileView } from "../sync/profile";
export interface PeerMetadata {
	declaredBrowser: string | null;
	profileLabel: string | null;
	deviceLabel: string | null;
	notes: string | null;
}

export const PeerTemplate = {
	Safari: "Safari",
	Chrome: "Chrome",
	Firefox: "Firefox",
	Edge: "Edge",
	Custom: "custom",
} as const;
export type PeerTemplate = (typeof PeerTemplate)[keyof typeof PeerTemplate];

export interface CreatePeerInput {
	transient?: boolean;
	name: string;
	metadata: Partial<PeerMetadata>;
}

export function peerFromTemplate(options: {
	template: PeerTemplate;
	name: string;
}): CreatePeerInput {
	return {
		name: options.name.trim(),
		metadata: {
			declaredBrowser:
				options.template === PeerTemplate.Custom ? null : options.template,
		},
	};
}

export interface SyncPeerView {
	metadata: PeerMetadata;
	id: string;
	spokeId: string | null;
	browserFamily: string;
	hostProfileName: string | null;
	localStoreKey: string | null;
	capabilities: Record<string, unknown>;
	lastSeenAt: string | null;
}

export interface SyncPeerProgress {
	peerId: string;
	libraryId: string;
	lastAppliedClock: number;
	lastSyncAt: string | null;
}

export type PeerUpdate =
	| { action: "rename"; name: string | null }
	| { action: "detach" }
	| { action: "rebind"; spokeId: string; localStoreKey: string }
	| {
			action: "setMetadata";
			name?: string;
			metadata: PeerMetadata;
	  };

export interface SyncPeerLibraryProgress extends SyncPeerProgress {
	libraryName: string;
	libraryHeadClock: number;
}

export interface SyncPeerDetailView extends SyncPeerView {
	displayName: string;
	displayAlias?: string | null;
	matchedProfiles: MatchedSyncProfileView[];
	cursors: SyncPeerLibraryProgress[];
	openConflictCount: number;
}

export interface SyncPeerWithSpokeView extends SyncPeerDetailView {
	spokeName: string | null;
	spokeType: string;
	platform: string;
	trustLevel: string;
}
