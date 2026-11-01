import { InstallationLoader, Storage } from "@ethaxon/amagi-app-core/app/ports";
import type { AppCoreCapturedPage } from "@ethaxon/amagi-app-core/capture";
import { loadInstallationForWeb } from "@ethaxon/amagi-app-core/installation";
import { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "@ethaxon/amagi-app-core/settings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { BackgroundAuthSession } from "../auth/background-session";
import {
	type ContextMenuHandlers,
	createContextMenuHandlers,
} from "../capture/context-menu";
import { TAKE_CAPTURE } from "../capture/menu-click";
import { CaptureRequestStore } from "../capture/request-store";
import { ExtensionStorageLive } from "../storage/extension-storage";
import { createSyncMessageHandler } from "../sync/message-handler";
import type { SyncMessageResponse } from "../sync/messages";
import {
	BackgroundExtensionApi,
	type BackgroundExtensionApiTrait,
	backgroundBrowserLayer,
} from "./browser-api";

// The background worker's service graph. Loaded dynamically after
// `ensurePolyfills()` has settled, so all services may freely rely on Temporal,
// Explicit Resource Management, and Web Crypto primitives.

export class BackgroundAuth extends Context.Service<BackgroundAuth>()(
	"amagi/extension/BackgroundAuth",
	{
		make: Effect.gen(function* () {
			const browser = yield* BackgroundExtensionApi;
			const loadInstallation = yield* InstallationLoader;
			const storage = yield* Storage;
			return yield* Effect.acquireRelease(
				Effect.sync(
					() =>
						new BackgroundAuthSession(
							{
								storage,
								optionsPageUrl: browser.runtime.getURL("/options.html"),
							},
							loadInstallation,
						),
				),
				(session) => Effect.sync(() => session[Symbol.dispose]()),
			);
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make);
}

export class SyncMessageHandler extends Context.Service<SyncMessageHandler>()(
	"amagi/extension/SyncMessageHandler",
	{
		make: Effect.gen(function* () {
			return createSyncMessageHandler({
				loadInstallation: yield* InstallationLoader,
				browser: yield* BackgroundExtensionApi,
				storage: yield* Storage,
				auth: yield* BackgroundAuth,
			});
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make);
}

export class PendingCaptureRequests extends Context.Service<PendingCaptureRequests>()(
	"amagi/extension/PendingCaptureRequests",
	{
		make: Effect.gen(function* () {
			return new CaptureRequestStore((yield* Storage).session);
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make);
}

export class ContextMenuCapture extends Context.Service<ContextMenuCapture>()(
	"amagi/extension/ContextMenuCapture",
	{
		make: Effect.gen(function* () {
			const { local } = yield* Storage;
			return createContextMenuHandlers({
				browser: yield* BackgroundExtensionApi,
				readSettings: () => local.getJson(APP_CORE_CLIENT_SETTINGS_STORAGE_KEY),
				requests: yield* PendingCaptureRequests,
			});
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make);
}

/** Every background service, over the browser it is given. */
export const BackgroundLive = Layer.mergeAll(
	SyncMessageHandler.layer,
	ContextMenuCapture.layer,
).pipe(
	Layer.provideMerge(PendingCaptureRequests.layer),
	Layer.provideMerge(BackgroundAuth.layer),
	Layer.provideMerge(Layer.succeed(InstallationLoader, loadInstallationForWeb)),
	Layer.provideMerge(ExtensionStorageLive),
);

export interface BackgroundEventHandlers extends AsyncDisposable {
	handleMessage(
		message: unknown,
	): Promise<SyncMessageResponse | AppCoreCapturedPage | null>;
	handleAlarm(alarm: { name: string }): Promise<void>;
	contextMenu: ContextMenuHandlers;
	restore(): Promise<void>;
}

/**
 * Binds the extension event handlers to the supplied browser APIs.
 * Must be called only after `ensurePolyfills()` has completed.
 */
export async function createBackgroundEventHandlers(
	browser: BackgroundExtensionApiTrait,
): Promise<BackgroundEventHandlers> {
	const managedRuntime = ManagedRuntime.make(
		BackgroundLive.pipe(Layer.provideMerge(backgroundBrowserLayer(browser))),
	);
	try {
		const { syncHandler, contextCapture, requests } =
			await managedRuntime.runPromise(
				Effect.gen(function* () {
					return {
						syncHandler: yield* SyncMessageHandler,
						contextCapture: yield* ContextMenuCapture,
						requests: yield* PendingCaptureRequests,
					};
				}),
			);
		return {
			handleMessage: (message) =>
				message &&
				typeof message === "object" &&
				"type" in message &&
				message.type === TAKE_CAPTURE
					? requests.take()
					: syncHandler.handleMessage(message),
			handleAlarm: (alarm) => syncHandler.scheduler.handleAlarm(alarm),
			contextMenu: contextCapture,
			restore: () => syncHandler.scheduler.restore(),
			[Symbol.asyncDispose]: () => managedRuntime.dispose(),
		};
	} catch (error) {
		await managedRuntime.dispose();
		throw error;
	}
}
