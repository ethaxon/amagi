import { type } from "arktype";
import type { StorageService } from "../storage/service";

/** A page someone may want to save; always an `http(s):` address. */
export interface AppCoreCapturedPage {
	url: string;
	title: string;
}

/** What a host that lives inside a browser can offer for saving. */
export interface AppCoreTabCaptureClient {
	/** `null` when the active tab is not a web page. */
	getActiveTab(): Promise<AppCoreCapturedPage | null>;
	/** The web pages open in this window, in tab order. */
	listWindowTabs(): Promise<AppCoreCapturedPage[]>;
	/** What the context menu was used on, once; later calls answer `null`. */
	consumePendingContextCapture(): Promise<AppCoreCapturedPage | null>;
}

export const APP_CORE_CAPTURE_TARGET_STORAGE_KEY = "amagi.capture.target";

const captureTargetSchema = type({ libraryId: "string", folderId: "string" });

export type CaptureTarget = typeof captureTargetSchema.infer;

/** Remembers, on this client, where something was last saved. */
export class CaptureTargets {
	constructor(private readonly deps: { storageService: StorageService }) {}

	/** Best effort: without a memory there is still a default. */
	async load(): Promise<CaptureTarget | null> {
		try {
			const stored = captureTargetSchema(
				await this.deps.storageService.local.getJson(
					APP_CORE_CAPTURE_TARGET_STORAGE_KEY,
				),
			);
			return stored instanceof type.errors ? null : stored;
		} catch {
			return null;
		}
	}

	async remember(target: CaptureTarget): Promise<void> {
		try {
			await this.deps.storageService.local.setJson(
				APP_CORE_CAPTURE_TARGET_STORAGE_KEY,
				target,
			);
		} catch {
			// What was saved is saved; only the next default is lost.
		}
	}
}
