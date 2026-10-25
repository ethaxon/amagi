import type { StorageArea } from "@ethaxon/amagi-app-core/storage";
import {
	createEmptySyncState,
	type SyncState,
	type SyncStorage,
} from "@ethaxon/amagi-app-core/sync";

const SYNC_STATE_KEY = "amagi.sync.state";
export function createSyncStorage(area: StorageArea): SyncStorage {
	return {
		async loadState() {
			const stored = await area.getJson<Partial<SyncState>>(SYNC_STATE_KEY);
			const empty = createEmptySyncState();
			if (!stored || typeof stored !== "object" || Array.isArray(stored))
				return empty;
			return { ...empty, ...stored, pendingPlans: stored.pendingPlans ?? {} };
		},
		saveState(state) {
			return area.setJson(SYNC_STATE_KEY, state);
		},
	};
}
