import {
	createInMemoryRecordStore,
	type RecordStore,
} from "@securitydept/client";
import type { StorageArea } from "../storage/service";

export type { RecordStore } from "@securitydept/client";

export const AmagiAuthHost = {
	Dashboard: "dashboard",
	Extension: "extension",
	Test: "test",
} as const;

export type AmagiAuthHost = (typeof AmagiAuthHost)[keyof typeof AmagiAuthHost];

export const AMAGI_DEFAULT_OIDC_SOURCE = "default";

export interface AmagiAuthRoutePaths {
	loginPath: string;
	callbackPath: string;
	refreshPath: string;
	metadataRedeemPath: string;
	userInfoPath: string;
}

export interface CreateMemoryRecordStoreOptions {
	prefix?: string;
}

export interface CreateStorageAreaRecordStoreOptions {
	storageArea: StorageArea;
	prefix?: string;
}

export function createAmagiAuthRoutePaths(options: {
	oidcSource?: string;
}): AmagiAuthRoutePaths {
	const oidcSource = normalizeOidcSource(options.oidcSource);
	return {
		loginPath: `/api/auth/token-set/oidc/source/${oidcSource}/start`,
		callbackPath: `/auth/token-set/oidc/source/${oidcSource}/callback`,
		refreshPath: `/api/auth/token-set/oidc/source/${oidcSource}/refresh`,
		metadataRedeemPath: `/api/auth/token-set/oidc/source/${oidcSource}/metadata/redeem`,
		userInfoPath: `/api/auth/token-set/oidc/source/${oidcSource}/user-info`,
	};
}

export function createMemoryRecordStore(
	options: CreateMemoryRecordStoreOptions = {},
): RecordStore {
	if (!options.prefix) {
		return createInMemoryRecordStore();
	}

	const delegate = createInMemoryRecordStore();
	return {
		get(key) {
			return delegate.get(options.prefix + key);
		},
		set(key, value) {
			return delegate.set(options.prefix + key, value);
		},
		take(key) {
			return delegate.take?.(options.prefix + key) ?? Promise.resolve(null);
		},
		remove(key) {
			return delegate.remove(options.prefix + key);
		},
	};
}

export function createStorageAreaRecordStore(
	options: CreateStorageAreaRecordStoreOptions,
): RecordStore {
	const { prefix = "", storageArea } = options;
	return {
		async get(key) {
			const value = await storageArea.getRaw(prefix + key);
			return typeof value === "string" ? value : null;
		},
		async set(key, value) {
			await storageArea.setRaw(prefix + key, value);
		},
		async take(key) {
			const storageKey = prefix + key;
			const value = await storageArea.getRaw(storageKey);
			await storageArea.remove(storageKey);
			return typeof value === "string" ? value : null;
		},
		async remove(key) {
			await storageArea.remove(prefix + key);
		},
	};
}

export function normalizeBaseUrl(value: string): string {
	const trimmed = value.trim();
	return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

export function normalizeOidcSource(value: string | undefined): string {
	const trimmed = value?.trim();
	return trimmed ? trimmed : AMAGI_DEFAULT_OIDC_SOURCE;
}

export function tryParseJson(value: string): unknown | null {
	try {
		return JSON.parse(value) as unknown;
	} catch {
		return null;
	}
}
