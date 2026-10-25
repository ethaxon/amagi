import {
	BackgroundAuthSession,
	type ExtensionAuthClientFactory,
} from "../../auth/background-session";
import type { ExtensionStorageApiTrait } from "../../storage/api";
import { createExtensionStorageService } from "../../storage/extension-storage";
import { createSyncMessageHandler } from "../message-handler";

type Dependencies = Parameters<typeof createSyncMessageHandler>[0];
export function createTestSyncMessageHandler(
	options: Pick<Dependencies, "loadInstallation" | "scheduler"> & {
		browser: Dependencies["browser"] &
			Partial<ExtensionStorageApiTrait> & {
				runtime?: { getURL?(path: "/options.html"): string };
			};
		createAuthClient?: ExtensionAuthClientFactory;
	},
) {
	const storage = createExtensionStorageService(options.browser);
	const auth = new BackgroundAuthSession(
		{
			storage,
			optionsPageUrl: options.browser.runtime?.getURL?.("/options.html"),
		},
		options.loadInstallation,
		options.createAuthClient,
	);
	const handler = createSyncMessageHandler({ ...options, storage, auth });
	return {
		...handler,
		[Symbol.dispose]() {
			auth[Symbol.dispose]();
		},
	};
}
