import { InjectionToken, type Provider } from "injection-js";
import type { Observable } from "rxjs";
import type { ClientSettingsV1 } from "../auth/client-meta";
import type { RecordStore } from "../auth/core";

export type StorageValue<T> = T | Promise<T> | Observable<T>;

export interface StorageService {
	loadSettings(): StorageValue<ClientSettingsV1 | null | undefined>;
	saveSettings(settings: ClientSettingsV1): void | Promise<void>;
	createPersistentRecordStore(namespace: string): RecordStore;
	createSessionRecordStore(namespace: string): RecordStore;
}

export const APP_CORE_STORAGE_SERVICE = new InjectionToken<StorageService>(
	"APP_CORE_STORAGE_SERVICE",
);

export function provideStorageService(
	storageService: StorageService,
): Provider {
	return {
		provide: APP_CORE_STORAGE_SERVICE,
		useValue: storageService,
	};
}
