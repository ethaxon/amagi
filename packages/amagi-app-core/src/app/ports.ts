import * as Context from "effect/Context";
import type { AppCoreAuthEntryFactory } from "../auth/service";
import type { WebAuthnClient } from "../auth/webauthn";
import type { AppCoreCapturedPage, AppCoreTabCaptureClient } from "../capture";
import type { HttpService } from "../http/service";
import type { AppCoreSettingsInitializer } from "../settings/service";
import type { StorageService } from "../storage/service";
import type { LocalBookmarkSyncClient, ScheduledSyncClient } from "../sync";
import type { AppCoreHostConfig } from "./host";

// Host ports import only Effect as a value, so a background worker
// can share them without loading the UI.

// Ports every host composition root must provide. Optional sync capabilities are
// still provided explicitly (as `null`) so a forgotten adapter fails to compile
// instead of silently disabling a feature.

export class HostConfig extends Context.Service<
	HostConfig,
	AppCoreHostConfig
>()("amagi/HostConfig") {}
export class Storage extends Context.Service<Storage, StorageService>()(
	"amagi/Storage",
) {}
export class InstallationLoader extends Context.Service<
	InstallationLoader,
	import("../installation").ClientInstallationLoader
>()("amagi/InstallationLoader") {}
export class AuthEntryFactory extends Context.Service<
	AuthEntryFactory,
	AppCoreAuthEntryFactory
>()("amagi/AuthEntryFactory") {}
export class LocalBookmarkSync extends Context.Service<
	LocalBookmarkSync,
	LocalBookmarkSyncClient | null
>()("amagi/LocalBookmarkSync") {}

export class WebAuthn extends Context.Service<WebAuthn, WebAuthnClient>()(
	"amagi/WebAuthn",
) {}
export class FetchImpl extends Context.Service<FetchImpl, typeof fetch>()(
	"amagi/FetchImpl",
) {}
export class PublicHttp extends Context.Service<PublicHttp, HttpService>()(
	"amagi/PublicHttp",
) {}

export type RequiredHostService =
	| WebAuthn
	| FetchImpl
	| PublicHttp
	| HostConfig
	| Storage
	| InstallationLoader
	| AuthEntryFactory
	| LocalBookmarkSync;

// Ports with a default. Consuming one adds no requirement; a host overrides it
// with `Layer.succeed` or `Layer.effect`.

/** Checks for changes from the background; `null` for hosts without one. */
export const ScheduledSync = Context.Reference<ScheduledSyncClient | null>(
	"amagi/ScheduledSync",
	{ defaultValue: () => null },
);
/** A host may have a page waiting to be saved when it opens. */
export const CaptureRequest = Context.Reference<
	(() => Promise<AppCoreCapturedPage | null>) | null
>("amagi/CaptureRequest", { defaultValue: () => null });
/** Reads the browser's tabs; `null` for hosts that cannot. */
export const TabCapture = Context.Reference<AppCoreTabCaptureClient | null>(
	"amagi/TabCapture",
	{ defaultValue: () => null },
);
/**
 * Asks the user to let this host reach one more origin. Called directly from a
 * click, which browsers require. `null` for hosts that need no grant.
 */
export const OriginPermission = Context.Reference<
	((origin: string) => Promise<boolean>) | null
>("amagi/OriginPermission", { defaultValue: () => null });
/** `undefined` reads the stored settings. */
export const SettingsInitializer = Context.Reference<
	AppCoreSettingsInitializer | undefined
>("amagi/SettingsInitializer", { defaultValue: () => undefined });
