import type { LocalBookmarkAdapter } from "./adapter";
import { SyncApiError } from "./errors";
import type { SyncProfileView } from "./profile";
import type {
	AmagiSyncApi,
	RegisterPeerRequest,
	SyncSessionStartResponse,
} from "./protocol";
import {
	createEmptySyncState,
	type SyncState,
	type SyncStorage,
} from "./storage";

const DEFAULT_SESSION_CACHE_TTL_MS = 30_000;

export interface OpenedSyncSession {
	state: SyncState;
	peerId: string;
	session: SyncSessionStartResponse;
	fromCache?: boolean;
}

/**
 * Short-lived in-memory cache of an opened sync session so back-to-back calls
 * (e.g. binding lookup followed by preview) reuse the same session without
 * repeating `loadState()` + `POST /api/v1/sync/session/start`.
 */
export class SyncSessionCache {
	private entry: {
		key: string;
		expiresAt: number;
		value: OpenedSyncSession;
	} | null = null;
	private readonly ttlMs: number;
	private readonly now: () => number;

	public constructor(options?: { ttlMs?: number; now?: () => number }) {
		this.ttlMs = options?.ttlMs ?? DEFAULT_SESSION_CACHE_TTL_MS;
		this.now = options?.now ?? (() => Temporal.Now.instant().epochMilliseconds);
	}

	public get(key: string): OpenedSyncSession | null {
		if (!this.entry || this.entry.key !== key) {
			return null;
		}
		if (this.now() >= this.entry.expiresAt) {
			this.entry = null;
			return null;
		}
		return { ...this.entry.value, fromCache: true };
	}

	public set(key: string, value: OpenedSyncSession): void {
		this.entry = {
			key,
			expiresAt: this.now() + this.ttlMs,
			value: { ...value, fromCache: false },
		};
	}

	public invalidate(): void {
		this.entry = null;
	}
}

export interface SyncRegistrationMetadata {
	hostProfileName?: string | null;
	installationId: string;
	localStoreKey?: string;
}

export interface OpenSyncSessionOptions {
	api: Pick<AmagiSyncApi, "registerPeer" | "startSession">;
	adapter: Pick<LocalBookmarkAdapter, "getCapabilities">;
	storage: SyncStorage;
	registration: SyncRegistrationMetadata;
	/** Told which profile the server chose; must not fail. */
	onProfileSelected?: (profile: SyncProfileView) => Promise<void> | void;
	/** Optional short-lived session cache shared across sync requests. */
	sessionCache?: SyncSessionCache;
	/** Distinguishes server/account/config scopes within a shared cache. */
	sessionCacheKey?: string;
	/** Forces a fresh `startSession` call even when a cached session exists. */
	forceRefreshSession?: boolean;
}

async function registerSyncPeer(
	options: OpenSyncSessionOptions,
	baseState: SyncState,
	existingPeerId?: string,
) {
	const { canReadBookmarks, canWriteBookmarks } =
		await options.adapter.getCapabilities();
	const buildRegisterRequest = (
		spokeId: string | null,
	): RegisterPeerRequest => ({
		spoke: {
			installationId: options.registration.installationId,
			spokeId,
		},
		peer: {
			...(existingPeerId && { existingPeerId }),
			hostProfileName: options.registration.hostProfileName ?? null,
			localStoreKey: options.registration.localStoreKey ?? "browser-bookmarks",
			capabilities: { canReadBookmarks, canWriteBookmarks },
		},
	});
	const existingSpokeId = baseState.spokeId ?? null;
	let registerResponse: Awaited<ReturnType<typeof options.api.registerPeer>>;
	try {
		registerResponse = await options.api.registerPeer(
			buildRegisterRequest(existingSpokeId),
		);
	} catch (error) {
		// If the server lost the old spoke row (e.g. reset or account switch),
		// register cleanly as a new spoke instead of failing.
		if (
			existingSpokeId &&
			error instanceof SyncApiError &&
			error.code === "spoke_not_found"
		) {
			registerResponse = await options.api.registerPeer(
				buildRegisterRequest(null),
			);
		} else {
			throw error;
		}
	}
	const previous =
		baseState.peerId === registerResponse.peer.id
			? baseState
			: createEmptySyncState();
	const nextState = {
		...previous,
		spokeId: registerResponse.spoke.id,
		peerId: registerResponse.peer.id,
	};
	await options.storage.saveState(nextState);
	return nextState;
}

export async function bindLocalPeer(
	options: OpenSyncSessionOptions & { existingPeerId: string },
) {
	const state = await registerSyncPeer(
		options,
		await options.storage.loadState(),
		options.existingPeerId,
	);
	options.sessionCache?.invalidate();
	return state.peerId;
}

export async function withSyncSession<Result>(
	options: OpenSyncSessionOptions,
	run: (opened: OpenedSyncSession) => Promise<Result>,
): Promise<Result> {
	const opened = await openSyncSession(options);
	try {
		return await run(opened);
	} catch (error) {
		if (opened.fromCache && isRetryableCachedSessionError(error)) {
			options.sessionCache?.invalidate();
			const refreshed = await openSyncSession({
				...options,
				forceRefreshSession: true,
			});
			return await run(refreshed);
		}
		throw error;
	}
}

function isRetryableCachedSessionError(error: unknown): boolean {
	return (
		error instanceof SyncApiError &&
		(error.status === 401 ||
			error.code === "peer_not_found" ||
			error.code === "profile_not_found" ||
			error.code === "profile_disabled")
	);
}

function buildSessionCacheKey(options: OpenSyncSessionOptions): string {
	return (
		options.sessionCacheKey ??
		[
			options.registration.installationId,
			options.registration.localStoreKey ?? "browser-bookmarks",
			options.registration.hostProfileName ?? "",
		].join("\0")
	);
}

/** Registers this browser when needed and starts a session, whatever it is about to sync. */
export async function openSyncSession(
	options: OpenSyncSessionOptions,
): Promise<OpenedSyncSession> {
	const cacheKey = options.sessionCache ? buildSessionCacheKey(options) : null;
	if (!options.forceRefreshSession && options.sessionCache && cacheKey) {
		const cached = options.sessionCache.get(cacheKey);
		if (cached) {
			return cached;
		}
	}

	let state = await options.storage.loadState();

	const hadRegisteredPeer = Boolean(state.peerId);
	if (!state.peerId) {
		state = await registerSyncPeer(options, state);
	}
	let peerId = state.peerId;
	if (!peerId) {
		throw new Error("sync registration must produce a peerId");
	}

	let session: SyncSessionStartResponse;
	try {
		session = await options.api.startSession({
			peerId,
			preferredProfileId: null,
		});
		if (state.spokeId && session.peer.spokeId !== state.spokeId) {
			throw new SyncApiError({
				status: 404,
				code: "peer_not_found",
				message: "Peer binding changed",
			});
		}
	} catch (error) {
		// If the server was reset or the user switched accounts/servers, the stored
		// peerId no longer belongs to this principal. Re-register cleanly.
		if (
			hadRegisteredPeer &&
			error instanceof SyncApiError &&
			error.code === "peer_not_found"
		) {
			state = await registerSyncPeer(options, createEmptySyncState());
			peerId = state.peerId;
			if (!peerId) {
				throw new Error("sync registration must produce a peerId");
			}
			session = await options.api.startSession({
				peerId,
				preferredProfileId: null,
			});
		} else {
			throw error;
		}
	}
	if (!state.spokeId && session.peer.spokeId) {
		state = {
			...(await options.storage.loadState()),
			spokeId: session.peer.spokeId,
		};
		await options.storage.saveState(state);
	}
	await options.onProfileSelected?.(session.selectedProfile);
	const opened: OpenedSyncSession = {
		state,
		peerId,
		session,
		fromCache: false,
	};
	if (options.sessionCache && cacheKey) {
		options.sessionCache.set(cacheKey, opened);
	}
	return opened;
}
