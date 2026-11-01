import { createCryptoServiceForStd } from "@ethaxon/amagi-app-core/crypto";
import {
	createFetchHttpService,
	fetchForWeb,
} from "@ethaxon/amagi-app-core/http";
import {
	ClientApp,
	type ClientInstallationLoader,
} from "@ethaxon/amagi-app-core/installation";
import type { StorageService } from "@ethaxon/amagi-app-core/storage";
import type { LocalSyncStatusView } from "@ethaxon/amagi-app-core/sync";
import {
	AmagiSyncApiClient,
	applyAndAckSyncPlan,
	bindLocalPeer,
	deleteSyncBinding,
	type LocalSyncDependencies,
	LocalSyncStatus,
	listSyncBindings,
	previewLocalSyncPlan,
	rebuildPeerMappings,
	reopenLocalSyncPlan,
	runScheduledSync,
	SyncApiError,
	SyncDomainError,
	type SyncProfileView,
	type SyncStorage,
	upsertSyncBinding,
} from "@ethaxon/amagi-app-core/sync";
import type { BackgroundAuthSession } from "../auth/background-session";
import { loadBackgroundConnection } from "../auth/connection";
import { bookmarkCapabilities } from "../bookmarks/capabilities";
import { createBookmarkTreeAccessForWebExtension } from "../bookmarks/tree-access";
import {
	BookmarkUrlProjections,
	previewBookmarkUrls,
} from "../bookmarks/url-projection";
import type { WebExtensionBookmarksApiProvider } from "../bookmarks/webextension-api";
import { idleLocalSyncStatus } from "./local-status";
import {
	isLocalSyncMessage,
	isScheduledSyncMessage,
	isSyncRequest,
	type LocalSyncMessage,
	type LocalSyncMessageResponse,
	type SyncMessageResponse,
	SyncMessageType,
} from "./messages";
import type { SyncSchedulerExtensionApi } from "./scheduler";
import { SyncScheduler } from "./scheduler";
import { createSyncStorage } from "./storage";

export function createSyncMessageHandler(options: {
	loadInstallation: ClientInstallationLoader;
	browser: WebExtensionBookmarksApiProvider & SyncSchedulerExtensionApi;
	storage: StorageService;
	auth: BackgroundAuthSession;
	scheduler?: SyncScheduler;
}) {
	const { storage, auth } = options;
	const syncStorage = createSyncStorage(storage.local);
	const crypto = createCryptoServiceForStd();
	const sessionCache = auth.syncSessions;

	async function loadLocalSyncDependencies() {
		const settings = await loadBackgroundConnection(storage);
		const authorizationHeader = await auth.resolveAuthorizationHeader(settings);
		if (!authorizationHeader) return null;
		const capabilities = bookmarkCapabilities(options.browser);
		if (!capabilities.canReadBookmarks || !capabilities.canWriteBookmarks) {
			throw new Error(
				"browser bookmarks API is unavailable for local bookmark sync.",
			);
		}
		const installation = await options.loadInstallation({
			clientApp: ClientApp.Extension,
			storage: storage.local,
		});
		const oidcSource = settings.selectedAuthSource;
		return {
			crypto,
			api: new AmagiSyncApiClient({
				httpService: createFetchHttpService({ fetchImpl: fetchForWeb }),
				baseUrl: settings.apiBaseUrl,
				bearerToken: stripBearerPrefix(authorizationHeader),
				oidcSource,
			}),
			bookmarkTree: createBookmarkTreeAccessForWebExtension({
				browser: options.browser,
				storage: storage.local,
			}),
			storage: syncStorage,
			registration: {
				localStoreKey: "browser-bookmarks",
				capabilities,
				installationId: installation.installationId,
				hostProfileName: null,
			},
			sessionCache,
			sessionCacheKey: `${settings.apiBaseUrl}\0${oidcSource}`,
			onProfileSelected: (profile: SyncProfileView) =>
				// What the scan makes of it is no reason to fail a sync.
				scheduler.adoptProfile(profile).catch(() => undefined),
		};
	}
	let tail: Promise<unknown> = Promise.resolve();
	function serialized<T>(work: () => Promise<T>): Promise<T> {
		const result = tail.then(work);
		tail = result.catch(() => undefined);
		return result;
	}
	const scheduler: SyncScheduler =
		options.scheduler ??
		new SyncScheduler({
			browser: options.browser,
			storage: storage.local,
			runSync: (preset, automatic) =>
				serialized(async () => {
					const sync = await loadLocalSyncDependencies();
					return sync
						? runScheduledSync({
								sync,
								preset,
								autoApply: automatic,
							})
						: null;
				}),
		});

	return {
		scheduler,
		async handleMessage(message: unknown): Promise<SyncMessageResponse> {
			if (!isSyncRequest(message)) {
				return {
					status: LocalSyncStatus.Error,
					message: "unsupported extension message",
				};
			}

			if (isScheduledSyncMessage(message)) {
				return scheduler.handleMessage(message);
			}

			if (message.type === SyncMessageType.GetLocalSyncStatus) {
				return readStatus(syncStorage);
			}

			return serialized(async (): Promise<SyncMessageResponse> => {
				try {
					const sync = await loadLocalSyncDependencies();
					if (!sync) {
						return {
							status: LocalSyncStatus.Error,
							code: "unauthenticated",
							message:
								"Log in from the popup or options page before running manual sync.",
						};
					}
					if (isLocalSyncMessage(message)) {
						const response = await runLocalSyncMessage(message, sync);
						if (message.type === SyncMessageType.DeleteBinding) {
							await BookmarkUrlProjections.forget(
								storage.local,
								message.options.bindingId,
							);
						}
						if (message.type === SyncMessageType.ApplyPlan) {
							void scheduler.refreshAfterSync().catch(() => undefined);
						}
						return response;
					}
					return await rebuildPeerMappings({
						...sync,
						dryRun: message.dryRun,
					});
				} catch (error: unknown) {
					if (error instanceof SyncApiError && error.status === 401) {
						sessionCache.invalidate();
					}
					if (
						error instanceof SyncApiError ||
						error instanceof SyncDomainError
					) {
						return {
							status: LocalSyncStatus.Error,
							code: error.code,
							message: error.message,
						};
					}
					return {
						status: LocalSyncStatus.Error,
						message: error instanceof Error ? error.message : String(error),
					};
				}
			});
		},
	};
}

async function runLocalSyncMessage(
	message: LocalSyncMessage,
	options: LocalSyncDependencies,
): Promise<LocalSyncMessageResponse> {
	switch (message.type) {
		case SyncMessageType.BindLocalPeer:
			return {
				ok: true,
				result: await bindLocalPeer({
					...options,
					existingPeerId: message.options.existingPeerId,
				}),
			};
		case SyncMessageType.ListBindings:
			return {
				ok: true,
				result: await listSyncBindings({ ...message.options, ...options }),
			};
		case SyncMessageType.UpsertBinding:
			return {
				ok: true,
				result: await upsertSyncBinding({
					...options,
					binding: message.options,
				}),
			};
		case SyncMessageType.DeleteBinding:
			return {
				ok: true,
				result: await deleteSyncBinding({ ...message.options, ...options }),
			};
		case SyncMessageType.ReopenPreview: {
			const plan = await reopenLocalSyncPlan({
				...message.options,
				...options,
			});
			return { ok: true, result: plan ? previewBookmarkUrls(plan) : null };
		}
		case SyncMessageType.PreviewPlan:
			return {
				ok: true,
				result: previewBookmarkUrls(
					await previewLocalSyncPlan({ ...message.options, ...options }),
				),
			};
		case SyncMessageType.ResolvePlan:
			return {
				ok: true,
				result: previewBookmarkUrls(
					await options.api.resolveSyncPlan(message.options),
				),
			};
		case SyncMessageType.ApplyPlan:
			return {
				ok: true,
				result: await applyAndAckSyncPlan({ ...message.options, ...options }),
			};
	}
}

async function readStatus(
	syncStorage: SyncStorage,
): Promise<LocalSyncStatusView> {
	const { lastSyncStatus, pendingPlans } = await syncStorage.loadState();
	if (Object.values(pendingPlans).some((pending) => pending.serverApplied)) {
		return {
			status: LocalSyncStatus.RecoveryRequired,
			message:
				"The last sync reached the cloud, but this browser did not finish its half. Preview again to finish it.",
		};
	}
	return lastSyncStatus
		? { status: lastSyncStatus.state, message: lastSyncStatus.message }
		: idleLocalSyncStatus;
}

function stripBearerPrefix(authorizationHeader: string) {
	return authorizationHeader.replace(/^Bearer\s+/u, "");
}
