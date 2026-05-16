import type { BookmarkTreeViewModel } from "@ethaxon/amagi-bookmark-ui";
import type { BrowserBookmarkTargetView } from "@ethaxon/amagi-sync-client";
import {
	type BrowserLike,
	discoverBrowserBookmarkTargets,
} from "@ethaxon/amagi-webext";
import { queryOptions } from "@tanstack/react-query";

import {
	loadBrowserExtensionConfig,
	loadExtensionAuthState,
	requestExtensionStatus,
	resolveExtensionAuthorizationHeader,
} from "../extension/runtime";
import type {
	ExtensionAuthState,
	ExtensionConfig,
	ExtensionViewState,
} from "../extension/state";
import { validateExtensionConfig } from "../extension/state";
import {
	loadExtensionBookmarkTree,
	toNativeTransferErrorMessage,
} from "./options";

export interface ExtensionBookmarkTreeQueryData {
	message: string;
	tree: BookmarkTreeViewModel | null;
}

export interface ExtensionNativeTargetsQueryData {
	message: string;
	targets: BrowserBookmarkTargetView[];
}

export const extensionQueryKeys = {
	auth: () => ["extension", "auth"] as const,
	bookmarkTree: (config: ExtensionConfig) =>
		[
			"extension",
			"bookmark-tree",
			config.apiBaseUrl,
			config.oidcSource,
			config.devBearerToken.length > 0,
		] as const,
	bookmarkTreeRoot: () => ["extension", "bookmark-tree"] as const,
	config: () => ["extension", "config"] as const,
	nativeTargets: () => ["extension", "native-targets"] as const,
	status: () => ["extension", "status"] as const,
};

export function extensionStatusQueryOptions(browserApi: BrowserLike) {
	return queryOptions<ExtensionViewState>({
		queryKey: extensionQueryKeys.status(),
		queryFn: () => requestExtensionStatus(browserApi),
	});
}

export function extensionConfigQueryOptions(browserApi: BrowserLike) {
	return queryOptions<ExtensionConfig>({
		queryKey: extensionQueryKeys.config(),
		queryFn: () => loadBrowserExtensionConfig(browserApi),
	});
}

export function extensionAuthQueryOptions(browserApi: BrowserLike) {
	return queryOptions<ExtensionAuthState>({
		queryKey: extensionQueryKeys.auth(),
		queryFn: () => loadExtensionAuthState(browserApi),
	});
}

export function extensionBookmarkTreeQueryOptions(
	browserApi: BrowserLike,
	config: ExtensionConfig,
) {
	return queryOptions<ExtensionBookmarkTreeQueryData>({
		queryKey: extensionQueryKeys.bookmarkTree(config),
		queryFn: async () => {
			const validatedConfig = validateExtensionConfig(config);
			if (!validatedConfig.isValid) {
				throw new Error(validatedConfig.message);
			}

			const authorizationHeader = await resolveExtensionAuthorizationHeader(
				browserApi,
				validatedConfig.config,
			);
			if (!authorizationHeader) {
				return {
					message:
						"Log in or configure the advanced dev bearer fallback to load amagi bookmarks.",
					tree: null,
				};
			}

			const tree = await loadExtensionBookmarkTree(
				validatedConfig.config,
				authorizationHeader,
			);

			return {
				message: tree
					? `Loaded bookmark library ${tree.library.name}.`
					: "No normal bookmark library is available.",
				tree,
			};
		},
	});
}

export function extensionNativeTargetsQueryOptions(browserApi: BrowserLike) {
	return queryOptions<ExtensionNativeTargetsQueryData>({
		queryKey: extensionQueryKeys.nativeTargets(),
		queryFn: async () => {
			try {
				const targets = await discoverBrowserBookmarkTargets(browserApi);
				return {
					message:
						targets.length > 0
							? `Loaded ${targets.length} native browser bookmark target(s).`
							: "No native browser bookmark folders are available.",
					targets,
				};
			} catch (error: unknown) {
				throw new Error(toNativeTransferErrorMessage(error));
			}
		},
	});
}
