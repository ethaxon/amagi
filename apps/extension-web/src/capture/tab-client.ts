import { Storage, TabCapture } from "@ethaxon/amagi-app-core/app/ports";
import type {
	AppCoreCapturedPage,
	AppCoreTabCaptureClient,
} from "@ethaxon/amagi-app-core/capture";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ExtensionPageApi, type ExtensionTabInfo } from "../pages/browser-api";
import { isWebUrl } from "./menu-click";
import { consumePendingCapture } from "./pending-capture";

export const ExtensionTabCaptureLive = Layer.effect(
	TabCapture,
	Effect.gen(function* () {
		const browserApi = yield* ExtensionPageApi;
		const storageService = yield* Storage;
		return {
			async getActiveTab() {
				const tabs = await browserApi.tabs?.query({
					active: true,
					currentWindow: true,
				});
				return tabs?.flatMap(toCapturedPage).at(0) ?? null;
			},
			async listWindowTabs() {
				const tabs = await browserApi.tabs?.query({ currentWindow: true });
				return tabs?.flatMap(toCapturedPage) ?? [];
			},
			consumePendingContextCapture: () => consumePendingCapture(storageService),
		} satisfies AppCoreTabCaptureClient;
	}),
);

/** Browser pages, extension pages, and local files are not bookmarks to share. */
function toCapturedPage(tab: ExtensionTabInfo): AppCoreCapturedPage[] {
	return isWebUrl(tab.url)
		? [{ url: tab.url, title: tab.title?.trim() ?? "" }]
		: [];
}
