import type { AppCoreCapturedPage } from "@ethaxon/amagi-app-core/capture";
import type { StorageArea } from "@ethaxon/amagi-app-core/storage";
import { type } from "arktype";
import { isWebUrl } from "./menu-click";

const STORAGE_KEY = "amagi.extension.pending-capture";
const REQUEST_TTL_MS = 10 * 60_000;
const pendingPage = type({
	url: "string",
	title: "string",
	createdAt: "number",
});

/** The worker serializes a click and its receipt even if the popup opens
 * before the first storage write settles. An editor never writes here. */
export class CaptureRequestStore {
	private settled = Promise.resolve();
	constructor(private readonly area: StorageArea) {}

	store(page: AppCoreCapturedPage) {
		const write = this.settled.then(() =>
			this.area.setJson(STORAGE_KEY, {
				...page,
				createdAt: Temporal.Now.instant().epochMilliseconds,
			}),
		);
		this.settled = write.catch(() => undefined);
		return write;
	}

	take(): Promise<AppCoreCapturedPage | null> {
		const read = this.settled.then(async () => {
			const value = await this.area.getJson<unknown>(STORAGE_KEY);
			if (value == null) return null;
			await this.area.remove(STORAGE_KEY);
			if (!pendingPage.allows(value) || !isWebUrl(value.url)) return null;
			const age = Temporal.Now.instant().epochMilliseconds - value.createdAt;
			if (age < 0 || age >= REQUEST_TTL_MS) return null;
			return { url: value.url, title: value.title };
		});
		this.settled = read.then(
			() => undefined,
			() => undefined,
		);
		return read;
	}
}
