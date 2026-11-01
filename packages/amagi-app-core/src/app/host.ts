import type { ClientApp } from "../installation";
import type { HostPresentation } from "./presentation";

export const AppCoreAuthenticatedHomePath = {
	Libraries: "/libraries",
	Sync: "/sync",
	ClientSettings: "/client-settings",
} as const;

export type AppCoreAuthenticatedHomeRoute =
	(typeof AppCoreAuthenticatedHomePath)[keyof typeof AppCoreAuthenticatedHomePath];

export interface AppCoreHostConfig {
	presentation: HostPresentation;
	crypto: import("../crypto").CryptoService;
	supportsExtensionRpMode?: boolean;
	/** Reopen the task on a surface the host may dismiss without warning. */
	resumesViewSession?: boolean;
	/** Names the surface this host renders, shown beside the product name. */
	surfaceName: string;
	clientAppLabel: import("../i18n").SimpleMessageKey;
	clientApp: ClientApp;
	authenticatedHomePath: AppCoreAuthenticatedHomeRoute;
	/** Where other pages can send something to save, when this host has a web address. */
	captureUrl?: string;
	/**
	 * This surface delegates passkey verification to an eligible origin.
	 */
	passkeyChecksElsewhere?: boolean;
	/**
	 * Opens the current route in a full-page window or tab (used by compact
	 * browser extension popup and side panel surfaces).
	 */
	openInFullPage?: (targetPath: string) => Promise<void> | void;
	/**
	 * Opens an external web URL in a new browser tab when the host surface
	 * cannot or should not navigate in place.
	 */
	openExternalUrl: (url: string) => Promise<void> | void;
}
