import { expect, it, vi } from "vitest";
import { startChromeDevelopment } from "../dev-chrome.ts";

it("closes a silent Chrome run before retrying and waits for the new worker", async () => {
	const events: string[] = [];
	let attempt = 0;
	let lateReady = () => {};
	const create = async (ready: () => void) => {
		const id = ++attempt;
		return {
			currentOutput: {},
			async start() {
				events.push(`start ${id}`);
				if (id === 1) lateReady = ready;
				else ready();
			},
			async stop() {
				events.push(`stop ${id}`);
				lateReady();
			},
		};
	};
	await startChromeDevelopment({ create, timeoutMs: 1 });
	expect(events).toEqual(["start 1", "stop 1", "start 2"]);
});

it("stops after a second missing handshake and never retries a failed build", async () => {
	const stop = vi.fn(async () => {});
	const silent = async () => ({
		currentOutput: {},
		start: async () => {},
		stop,
	});
	await expect(
		startChromeDevelopment({ create: silent, timeoutMs: 1 }),
	).rejects.toThrow("background worker");
	expect(stop).toHaveBeenCalledTimes(2);
	const start = vi.fn(async () => {
		throw new Error("invalid entrypoint");
	});
	await expect(
		startChromeDevelopment({
			create: async () => ({ start, stop, currentOutput: undefined }),
		}),
	).rejects.toThrow("invalid entrypoint");
	expect(start).toHaveBeenCalledTimes(1);
});
