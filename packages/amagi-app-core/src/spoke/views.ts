import type { SyncPeerDetailView } from "../sync-peer";
export interface SpokeView {
	clientApp: string;
	id: string;
	spokeName: string;
	spokeType: string;
	platform: string;
	trustLevel: string;
	lastSeenAt: string | null;
}

export interface SpokeDetailView extends SpokeView {
	createdAt: string;
	syncPeers: SyncPeerDetailView[];
}
