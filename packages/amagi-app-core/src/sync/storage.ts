import { cloneDeep } from "es-toolkit/object";
import type { LocalCreatedMapping } from "./protocol";

/** The plan the local peer previewed last, kept until it is acknowledged. */
export interface PendingPlanState {
	automatic: boolean;
	planId: string;
	localAnchorExternalId: string;
	/** Deterministic digest of the local subtree the plan was computed against. */
	localNodesDigest: string;
	/** The cloud half is committed, so the local half must be finished. */
	serverApplied: boolean;
	createdMappings: LocalCreatedMapping[];
}

export const LocalSyncStatus = {
	Error: "error",
	Idle: "idle",
	Synced: "synced",
	RecoveryRequired: "recovery-required",
} as const;

export type LocalSyncStatus =
	(typeof LocalSyncStatus)[keyof typeof LocalSyncStatus];

export interface LastSyncStatus {
	state: LocalSyncStatus;
	libraryId: string | null;
	updatedAt: string;
	message: string;
}

export interface SyncState {
	spokeId?: string | null;
	peerId: string | null;

	lastSyncStatus: LastSyncStatus | null;
	/** By binding. */
	pendingPlans: Record<string, PendingPlanState>;
}

export interface SyncStorage {
	loadState(): Promise<SyncState>;
	saveState(state: SyncState): Promise<void>;
}

export function createEmptySyncState(): SyncState {
	return {
		spokeId: null,
		peerId: null,

		lastSyncStatus: null,
		pendingPlans: {},
	};
}

export function createMemorySyncStorage(
	initialState?: Partial<SyncState>,
): SyncStorage {
	let state: SyncState = {
		...createEmptySyncState(),
		...initialState,
	};

	return {
		async loadState() {
			return cloneDeep(state);
		},
		async saveState(nextState) {
			state = cloneDeep(nextState);
		},
	};
}

export async function savePendingPlan(
	storage: SyncStorage,
	bindingId: string,
	pending: PendingPlanState | null,
): Promise<void> {
	const state = await storage.loadState();
	await storage.saveState({
		...state,
		pendingPlans: pending
			? { ...state.pendingPlans, [bindingId]: pending }
			: withoutPendingPlan(state.pendingPlans, bindingId),
	});
}

export function withoutPendingPlan(
	record: SyncState["pendingPlans"],
	bindingId: string,
): SyncState["pendingPlans"] {
	return Object.fromEntries(
		Object.entries(record).filter(([candidate]) => candidate !== bindingId),
	);
}
