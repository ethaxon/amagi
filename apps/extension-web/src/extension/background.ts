import { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "@ethaxon/amagi-app-core";
import {
	AmagiAuthClient,
	AmagiAuthHost,
	createAmagiAuthEnvironment,
	createStorageAreaRecordStore,
} from "@ethaxon/amagi-app-core/infra/auth";
import { createFetchHttpService } from "@ethaxon/amagi-app-core/infra/http";
import {
	AmagiApiError,
	AmagiSyncApiClient,
	ManualSyncDomainError,
	ManualSyncErrorCode,
	type ManualSyncResult,
	runManualSync,
	SyncClientError,
} from "@ethaxon/amagi-app-core/infra/manual-sync";
import {
	type BrowserLike,
	createWebExtBookmarkAdapter,
	createWebExtStorage,
	detectWebExtCapabilities,
} from "@ethaxon/amagi-app-core/infra/webext";
import { createExtensionStorageService } from "../infra/storage/service";
import {
	type ExtensionMessage,
	type ExtensionMessageResponse,
	ExtensionMessageType,
	isExtensionMessage,
} from "./messaging";
import {
	defaultExtensionConfig,
	defaultExtensionViewState,
	type ExtensionAuthState,
	ExtensionAuthStateStatus,
	type ExtensionConfig,
	type ExtensionViewState,
	ExtensionViewStateStatus,
	selectedOidcSource,
	validateExtensionConfig,
} from "./state";

interface ExtensionAuthBrowserLike extends BrowserLike {
	runtime?: BrowserLike["runtime"] & {
		getURL?: (
			path: `/options.html${string}` | `/popup.html${string}`,
		) => string;
	};
	tabs?: {
		create?: (createProperties: { url?: string }) => Promise<unknown>;
	};
}

type ExtensionAuthClientFactory = (
	browser: ExtensionAuthBrowserLike,
	config: ExtensionConfig,
) => AmagiAuthClient;

export function createBackgroundController(options: {
	browser: BrowserLike;
	createAuthClient?: ExtensionAuthClientFactory;
}) {
	return {
		async handleMessage(message: unknown): Promise<ExtensionMessageResponse> {
			if (!isExtensionMessage(message)) {
				return {
					status: ExtensionViewStateStatus.Error,
					message: "unsupported extension message",
					previewSummary: null,
				};
			}

			const syncStorage = createWebExtStorage({
				storageArea: options.browser.storage?.local ?? missingStorageArea(),
			});
			if (message.type === ExtensionMessageType.Status) {
				return readStatus(syncStorage);
			}

			const config = await loadBrowserExtensionConfig(options.browser);
			const validatedConfig = validateExtensionConfig(config);
			if (!validatedConfig.isValid) {
				return {
					status: ExtensionViewStateStatus.Error,
					message: validatedConfig.message,
					previewSummary: null,
				};
			}
			const normalizedConfig = validatedConfig.config;
			const authorizationHeader = await resolveManualSyncAuthorizationHeader(
				options.browser,
				normalizedConfig,
				options.createAuthClient,
			);
			if (!authorizationHeader) {
				return {
					status: ExtensionViewStateStatus.Error,
					message:
						"Log in from the popup or options page before running manual sync.",
					previewSummary: null,
				};
			}

			const capabilities = await detectWebExtCapabilities(options.browser);
			if (!capabilities.canReadBookmarks || !capabilities.canWriteBookmarks) {
				return {
					status: ExtensionViewStateStatus.Error,
					message: "browser bookmarks API is unavailable for manual sync.",
					previewSummary: null,
				};
			}
			if (!capabilities.canUseStorage) {
				return {
					status: ExtensionViewStateStatus.Error,
					message: "browser storage API is unavailable for manual sync.",
					previewSummary: null,
				};
			}

			try {
				return await runManualSync({
					api: new AmagiSyncApiClient({
						baseUrl: normalizedConfig.apiBaseUrl,
						bearerToken: stripBearerPrefix(authorizationHeader),
						oidcSource: selectedOidcSource(normalizedConfig),
					}),
					adapter: createWebExtBookmarkAdapter({ browser: options.browser }),
					storage: syncStorage,
					auth: toManualSyncAuthContext(capabilities),
					confirmApply: () => message.type === ExtensionMessageType.Apply,
				});
			} catch (error: unknown) {
				if (
					error instanceof ManualSyncDomainError &&
					error.code === ManualSyncErrorCode.NoIncludedLibrary
				) {
					return {
						status: ExtensionViewStateStatus.Error,
						message:
							"No normal library is available for manual sync. Open Dashboard, create a normal demo library, then run Preview Manual Sync again.",
						previewSummary: null,
					};
				}
				if (error instanceof AmagiApiError) {
					return {
						status: ExtensionViewStateStatus.Error,
						message: `${error.code}: ${error.message}`,
						previewSummary: null,
					};
				}
				if (error instanceof SyncClientError) {
					return {
						status: ExtensionViewStateStatus.Error,
						message: error.message,
						previewSummary: null,
					};
				}
				return {
					status: ExtensionViewStateStatus.Error,
					message: error instanceof Error ? error.message : String(error),
					previewSummary: null,
				};
			}
		},
	};
}

export async function requestExtensionStatus(
	browser: BrowserLike,
): Promise<ExtensionViewState> {
	const response = await browser.runtime?.sendMessage?.({
		type: ExtensionMessageType.Status,
	});
	return isExtensionViewState(response)
		? response
		: {
				status: ExtensionViewStateStatus.Error,
				message:
					"extension background worker did not return a status response.",
				previewSummary: null,
			};
}

export async function requestManualSync(
	browser: BrowserLike,
	message: ExtensionMessage,
): Promise<ManualSyncResult | ExtensionViewState> {
	const response = await browser.runtime?.sendMessage?.(message);
	return isManualSyncResult(response) || isExtensionViewState(response)
		? response
		: {
				status: ExtensionViewStateStatus.Error,
				message:
					"extension background worker did not return a manual sync response.",
				previewSummary: null,
			};
}

export async function loadExtensionAuthState(
	browser: ExtensionAuthBrowserLike,
): Promise<ExtensionAuthState> {
	const config = await loadBrowserExtensionConfig(browser);
	const validatedConfig = validateExtensionConfig(config);
	if (!validatedConfig.isValid) {
		return {
			status: ExtensionAuthStateStatus.Error,
			message: validatedConfig.message,
			displayName: null,
			subject: null,
		};
	}

	let authClient: AmagiAuthClient | undefined;
	try {
		authClient = createExtensionAuthClient(browser, validatedConfig.config);
		const snapshot = await authClient.ensureReady();
		const authorizationHeader =
			await authClient.ensureBoundAuthorizationHeader();

		if (!snapshot || !authorizationHeader) {
			return {
				status: ExtensionAuthStateStatus.Unauthenticated,
				message:
					"No token-set session is active. Log in from this extension to enable manual sync.",
				displayName: null,
				subject: null,
			};
		}

		return {
			status: ExtensionAuthStateStatus.Authenticated,
			message:
				"Authenticated via backend-oidc token-set. Manual sync will use the shared browser-owned bearer principal.",
			displayName: readPrincipalDisplayName(snapshot),
			subject: readPrincipalSubject(snapshot),
		};
	} catch (error: unknown) {
		return {
			status: ExtensionAuthStateStatus.Error,
			message: error instanceof Error ? error.message : String(error),
			displayName: null,
			subject: null,
		};
	} finally {
		authClient?.dispose();
	}
}

export async function startExtensionLogin(
	browser: ExtensionAuthBrowserLike,
): Promise<void> {
	const config = await loadBrowserExtensionConfig(browser);
	const validatedConfig = validateExtensionConfig(config);
	if (!validatedConfig.isValid) {
		throw new Error(validatedConfig.message);
	}

	const authClient = createExtensionAuthClient(browser, validatedConfig.config);
	let loginUrl: string;
	try {
		loginUrl = authClient.createLoginUrl();
	} finally {
		authClient.dispose();
	}
	if (browser.tabs?.create) {
		await browser.tabs.create({ url: loginUrl });
		return;
	}
	if (typeof globalThis.location?.assign === "function") {
		globalThis.location.assign(loginUrl);
		return;
	}
	throw new Error("browser tabs API is unavailable for launching auth");
}

export async function clearExtensionAuth(
	browser: ExtensionAuthBrowserLike,
): Promise<void> {
	const config = await loadBrowserExtensionConfig(browser);
	const validatedConfig = validateExtensionConfig(config);
	if (!validatedConfig.isValid) {
		throw new Error(validatedConfig.message);
	}

	const authClient = createExtensionAuthClient(browser, validatedConfig.config);
	try {
		await authClient.logout();
	} finally {
		authClient.dispose();
	}
}

export async function resolveExtensionAuthorizationHeader(
	browser: ExtensionAuthBrowserLike,
	config: ExtensionConfig,
): Promise<string | null> {
	return resolveManualSyncAuthorizationHeader(browser, config);
}

export function manualSyncResultToViewState(
	result: ManualSyncResult | ExtensionViewState,
): ExtensionViewState {
	if ("previewSummary" in result) {
		return result;
	}
	return {
		status: result.status,
		message: describeManualSyncResult(result),
		previewSummary: result.preview.summary,
	};
}

export async function loadBrowserExtensionConfig(
	browser: BrowserLike,
): Promise<ExtensionConfig> {
	const stored = await createExtensionStorageService(
		browser,
	).local.getJson<ExtensionConfig>(APP_CORE_CLIENT_SETTINGS_STORAGE_KEY);
	if (typeof stored !== "object" || stored === null) {
		return { ...defaultExtensionConfig };
	}
	return stored;
}

export async function saveBrowserExtensionConfig(
	browser: BrowserLike,
	config: ExtensionConfig,
): Promise<void> {
	const validatedConfig = validateExtensionConfig(config);
	if (!validatedConfig.isValid) {
		throw new Error(validatedConfig.message);
	}

	await createExtensionStorageService(browser).local.setJson(
		APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
		validatedConfig.config,
	);
}

async function readStatus(syncStorage: ReturnType<typeof createWebExtStorage>) {
	const syncState = await syncStorage.loadState();
	return syncState.lastSyncStatus
		? {
				status: syncState.lastSyncStatus.state,
				message: syncState.lastSyncStatus.message,
				previewSummary: syncState.pendingPreview?.preview.summary ?? null,
			}
		: defaultExtensionViewState;
}

function createExtensionAuthClient(
	browser: ExtensionAuthBrowserLike,
	config: ExtensionConfig,
) {
	const storageService = createExtensionStorageService(browser);
	const optionsPageUrl = browser.runtime?.getURL?.("/options.html");

	return new AmagiAuthClient({
		baseUrl: config.apiBaseUrl,
		oidcSource: selectedOidcSource(config),
		host: AmagiAuthHost.Extension,
		httpService: createFetchHttpService(),
		defaultPostAuthRedirectUri: optionsPageUrl,
		environment: createAmagiAuthEnvironment({
			persistentStorage: createStorageAreaRecordStore({
				storageArea: storageService.local,
				prefix: "amagi.extension.auth.",
			}),
			sessionStorage: createStorageAreaRecordStore({
				storageArea: storageService.session,
				prefix: "amagi.extension.auth.",
			}),
		}),
	});
}

async function resolveManualSyncAuthorizationHeader(
	browser: ExtensionAuthBrowserLike,
	config: ExtensionConfig,
	createAuthClient: ExtensionAuthClientFactory = createExtensionAuthClient,
) {
	const authClient = createAuthClient(browser, config);
	try {
		return await authClient.ensureBoundAuthorizationHeader();
	} finally {
		authClient.dispose();
	}
}

function toManualSyncAuthContext(capabilities: {
	browserFamily?: string;
	manifestVersion?: number;
}) {
	return {
		deviceName: "Amagi WebExtension",
		deviceType: "desktop",
		platform: globalThis.navigator?.userAgent ?? "webext",
		browserFamily: capabilities.browserFamily ?? "unknown",
		browserProfileName: capabilities.manifestVersion === 2 ? "MV2" : "Default",
		extensionInstanceId: `amagi-extension-${capabilities.browserFamily ?? "unknown"}`,
	};
}

function describeManualSyncResult(result: ManualSyncResult): string {
	switch (result.status) {
		case "synced":
			return "manual sync completed successfully";
		case "needs-user-resolution":
			return "manual sync preview requires user resolution";
		case "awaiting-confirmation":
			return "manual sync preview is ready for confirmation";
		case "recovery-required":
			return "manual sync requires recovery before retry";
	}
}

function stripBearerPrefix(authorizationHeader: string) {
	return authorizationHeader.replace(/^Bearer\s+/u, "");
}

function readPrincipalDisplayName(
	snapshot: {
		metadata?: { principal?: { displayName?: unknown } };
	} | null,
) {
	return typeof snapshot?.metadata?.principal?.displayName === "string"
		? snapshot.metadata.principal.displayName
		: null;
}

function readPrincipalSubject(
	snapshot: {
		metadata?: { principal?: { subject?: unknown } };
	} | null,
) {
	return typeof snapshot?.metadata?.principal?.subject === "string"
		? snapshot.metadata.principal.subject
		: null;
}

function isExtensionViewState(value: unknown): value is ExtensionViewState {
	return (
		typeof value === "object" &&
		value !== null &&
		"status" in value &&
		typeof value.status === "string" &&
		"message" in value &&
		typeof value.message === "string" &&
		"previewSummary" in value
	);
}

function isManualSyncResult(value: unknown): value is ManualSyncResult {
	return (
		typeof value === "object" &&
		value !== null &&
		"status" in value &&
		typeof value.status === "string" &&
		"preview" in value &&
		typeof value.preview === "object" &&
		value.preview !== null
	);
}

function missingStorageArea() {
	return {
		async get() {
			return {};
		},
		async set() {
			throw new Error("browser storage API is unavailable");
		},
	};
}
