import {
	type FoundationEnvironment,
	RouterNavigationMode,
	type RouterTrait,
	type StorageTrait,
} from "@securitydept/client";
import {
	createEnvironmentForNativeWeb,
	createRouterForNativeWeb,
} from "@securitydept/client/web";
export function createAmagiAuthEnvironmentForWeb(capabilities: {
	persistentStorage: StorageTrait;
	sessionStorage: StorageTrait;
	/** Opens auth redirects outside the current document (e.g. extension popup/side panel via tabs.create). */
	openExternalUrl?: (url: string) => Promise<void> | void;
}): FoundationEnvironment {
	const { openExternalUrl, persistentStorage, sessionStorage } = capabilities;

	if (!openExternalUrl) {
		return createEnvironmentForNativeWeb({
			persistentStorage,
			sessionStorage,
		});
	}

	const nativeRouter = createRouterForNativeWeb();
	const router: RouterTrait = {
		currentUrl() {
			return nativeRouter?.currentUrl() ?? null;
		},
		async navigate(request) {
			if (request.mode === RouterNavigationMode.External) {
				await openExternalUrl(request.url.toString());
				return;
			}
			await nativeRouter?.navigate(request);
		},
	};
	return createEnvironmentForNativeWeb({
		persistentStorage,
		sessionStorage,
		router,
	});
}
