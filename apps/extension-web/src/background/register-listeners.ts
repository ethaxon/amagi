import { ensurePolyfills } from "@ethaxon/amagi-app-core/polyfills";
import { beginMenuCapture } from "../capture/menu-click";
import type {
	BackgroundExtensionApiTrait,
	BackgroundMessageListener,
} from "./browser-api";
import type { BackgroundEventHandlers } from "./event-handlers";

export interface BackgroundListenerOptions {
	browser: BackgroundExtensionApiTrait;
	preparePolyfills?: () => Promise<void>;
}

/**
 * MV3 Service Worker bootstrap shell: synchronously registers all wakeup
 * listeners in turn 1 without awaiting or evaluating any polyfill-dependent
 * modules, then awaits `ensurePolyfills()` once before dynamically importing
 * and binding the background event handlers.
 */
export function registerBackgroundListeners(
	options: BackgroundListenerOptions,
): {
	ready: Promise<BackgroundEventHandlers>;
} {
	const { browser } = options;
	const preparePolyfills =
		options.preparePolyfills ?? (() => ensurePolyfills());
	const ready = preparePolyfills().then(async () => {
		const { createBackgroundEventHandlers } = await import("./event-handlers");
		return createBackgroundEventHandlers(browser);
	});
	// Restores scheduled scan alarm/badge once ready and prevents unhandled
	// rejection noise on cold startup; callers still observe startup errors.
	void ready.then((handlers) => handlers.restore()).catch(() => undefined);

	const onMessage: BackgroundMessageListener = (
		message,
		_sender,
		sendResponse,
	) => {
		void ready
			.then((handlers) => handlers.handleMessage(message))
			.then((response) => sendResponse(response))
			.catch((error: unknown) => {
				sendResponse({
					status: "error",
					message: error instanceof Error ? error.message : String(error),
				});
			});
		return true;
	};
	browser.runtime.onMessage.addListener(onMessage);

	browser.alarms.onAlarm.addListener((alarm) => {
		void ready
			.then((handlers) => handlers.handleAlarm(alarm))
			.catch(() => undefined);
	});

	if (browser.contextMenus) {
		browser.runtime.onInstalled.addListener(() => {
			void ready
				.then((handlers) => handlers.contextMenu.handleInstalled())
				.catch(() => undefined);
		});
		browser.storage.onChanged.addListener((changes, areaName) => {
			void ready
				.then((handlers) =>
					handlers.contextMenu.handleStorageChanged(changes, areaName),
				)
				.catch(() => undefined);
		});
		browser.contextMenus.onClicked.addListener((info, tab) => {
			const capture = beginMenuCapture({ info, tab, action: browser.action });
			if (!capture) return;
			void ready
				.then((handlers) => handlers.contextMenu.handleCapture(capture))
				.catch(() => undefined);
		});
	}

	return { ready };
}
