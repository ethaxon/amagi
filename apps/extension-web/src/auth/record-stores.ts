import { createStorageAreaRecordStore } from "@ethaxon/amagi-app-core/auth/record-store";
import type { StorageService } from "@ethaxon/amagi-app-core/storage";

/** Extension pages and the worker must agree on the persisted login namespace. */
export function createExtensionAuthRecordStores({
	local,
	session,
}: StorageService) {
	const prefix = "amagi.extension.auth.";
	return {
		persistentStorage: createStorageAreaRecordStore({
			storageArea: local,
			prefix,
		}),
		sessionStorage: createStorageAreaRecordStore({
			storageArea: session,
			prefix,
		}),
	};
}
