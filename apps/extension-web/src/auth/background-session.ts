import { AmagiAuthClient } from "@ethaxon/amagi-app-core/auth/client";
import { createStorageAreaRecordStore } from "@ethaxon/amagi-app-core/auth/record-store";
import {
	createFetchHttpService,
	fetchForWeb,
} from "@ethaxon/amagi-app-core/http";
import {
	ClientApp,
	type ClientInstallationLoader,
} from "@ethaxon/amagi-app-core/installation";
import type { StorageService } from "@ethaxon/amagi-app-core/storage";

import { SyncSessionCache } from "@ethaxon/amagi-app-core/sync";
import { createFoundationEnvironment } from "@securitydept/client";
import type { BackgroundConnection } from "./connection";

interface BackgroundSignInOptions {
	storage: StorageService;
	optionsPageUrl: string | undefined;
}
export type ExtensionAuthClientFactory = (
	options: BackgroundSignInOptions,
	config: BackgroundConnection,
	loadInstallation: ClientInstallationLoader,
) => AmagiAuthClient;

/**
 * The background's sign-in: one auth client per server and source, and the sync
 * sessions opened with it, which go when it does.
 */
export class BackgroundAuthSession implements Disposable {
	readonly syncSessions = new SyncSessionCache();
	private key: string | null = null;
	private client: AmagiAuthClient | null = null;

	public constructor(
		private readonly options: BackgroundSignInOptions,
		private readonly loadInstallation: ClientInstallationLoader,
		private readonly createAuthClient: ExtensionAuthClientFactory = createExtensionAuthClient,
	) {}

	public async resolveAuthorizationHeader(
		config: BackgroundConnection,
	): Promise<string | null> {
		const nextKey = `${config.apiBaseUrl}\0${config.selectedAuthSource}`;
		if (this.client && this.key !== nextKey) {
			this.resetClient();
		}
		if (!this.client) {
			this.client = this.createAuthClient(
				this.options,
				config,
				this.loadInstallation,
			);
			this.key = nextKey;
		}
		const activeClient = this.client;
		try {
			return await activeClient.ensureBoundAuthorizationHeader();
		} catch {
			await activeClient.invalidateSession().catch(() => undefined);
			if (this.client === activeClient) {
				this.resetClient();
			}
			return null;
		}
	}

	public [Symbol.dispose](): void {
		this.resetClient();
		this.syncSessions.invalidate();
	}

	private resetClient(): void {
		const current = this.client;
		this.client = null;
		this.key = null;
		if (current) {
			this.syncSessions.invalidate();
			current[Symbol.dispose]();
		}
	}
}

function createExtensionAuthClient(
	{ storage: storageService, optionsPageUrl }: BackgroundSignInOptions,
	config: BackgroundConnection,
	loadInstallation: ClientInstallationLoader,
) {
	return new AmagiAuthClient({
		baseUrl: config.apiBaseUrl,
		oidcSource: config.selectedAuthSource,
		loadInstallation,
		instanceStorage: storageService.local,
		clientApp: ClientApp.Extension,
		httpService: createFetchHttpService({ fetchImpl: fetchForWeb }),
		defaultPostAuthRedirectUri: optionsPageUrl,
		autoStart: true,
		environment: createFoundationEnvironment({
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
