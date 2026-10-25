import { readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

function loadWorker(fetchImpl: (request: unknown) => Promise<unknown>) {
	const listeners = new Map<string, (event: unknown) => void>();
	runInNewContext(read("public/sw.js"), {
		URL,
		Response,
		fetch: fetchImpl,
		self: {
			location: new URL("https://amagi.example/sw.js"),
			addEventListener: (type: string, listener: (event: unknown) => void) =>
				listeners.set(type, listener),
		},
	});
	return (url: string, init: { mode?: string; method?: string } = {}) => {
		const respondWith = vi.fn();
		listeners.get("fetch")?.({
			request: { url, mode: "navigate", method: "GET", ...init },
			respondWith,
		});
		return respondWith;
	};
}

describe("dashboard navigation service worker", () => {
	it("never touches the API, other origins, or anything but pages", () => {
		const request = loadWorker(async () => new Response());
		for (const [url, init] of [
			["https://amagi.example/api/v1/vault/libraries", {}],
			["https://amagi.example/api/v1/auth/start/default", {}],
			["https://amagi.example/api", {}],
			["https://api.example/anything", {}],
			["https://amagi.example/assets/app.js", { mode: "no-cors" }],
			["https://amagi.example/capture", { method: "POST" }],
		] as const) {
			expect(request(url, init)).not.toHaveBeenCalled();
		}
	});

	it("returns the online page or an uncached 503 when offline", async () => {
		const page = new Response("page");
		const online = loadWorker(async () => page)(
			"https://amagi.example/capture",
		);
		await expect(online.mock.calls[0]?.[0]).resolves.toBe(page);

		const offline = loadWorker(async () => {
			throw new TypeError("offline");
		})("https://amagi.example/libraries");
		const answer: Response = await offline.mock.calls[0]?.[0];
		expect(answer.status).toBe(503);
		expect(answer.headers.get("cache-control")).toBe("no-store");
		expect(await answer.text()).toContain("Amagi is not reachable");
	});
});
