import type { AppCoreCapturedPage } from "@ethaxon/amagi-app-core/capture";
import type { StorageService } from "@ethaxon/amagi-app-core/storage";

const PENDING_CAPTURE_STORAGE_KEY = "amagi.extension.pending-capture";
/** Older ones were given up on; opening the popup then means something else. */
const PENDING_CAPTURE_TTL_MS = 10 * 60_000;

interface PendingCapture extends AppCoreCapturedPage {
	createdAt: number;
}

export async function storePendingCapture(
	storage: StorageService,
	page: AppCoreCapturedPage,
): Promise<void> {
	await storage.session.setJson(PENDING_CAPTURE_STORAGE_KEY, {
		...page,
		createdAt: Temporal.Now.instant().epochMilliseconds,
	} satisfies PendingCapture);
}

export async function hasPendingCapture(
	storage: StorageService,
): Promise<boolean> {
	return (await readPendingCapture(storage)) !== null;
}

export async function consumePendingCapture(
	storage: StorageService,
): Promise<AppCoreCapturedPage | null> {
	const page = await readPendingCapture(storage);
	await storage.session.remove(PENDING_CAPTURE_STORAGE_KEY);
	return page;
}

async function readPendingCapture(
	storage: StorageService,
): Promise<AppCoreCapturedPage | null> {
	const stored = await storage.session.getJson<PendingCapture>(
		PENDING_CAPTURE_STORAGE_KEY,
	);
	return stored &&
		Temporal.Now.instant().epochMilliseconds - stored.createdAt <
			PENDING_CAPTURE_TTL_MS
		? { url: stored.url, title: stored.title }
		: null;
}
