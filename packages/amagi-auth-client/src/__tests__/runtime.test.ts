import { describe, expect, it, vi } from "vitest";

import { defaultClientSettings } from "../client-meta";
import {
	type ClientRuntimeAuthClientHandle,
	createClientRuntime,
} from "../runtime";

function createHandle(source: string) {
	const logout = vi.fn(async () => {});
	const dispose = vi.fn();
	const client = {
		authSnapshot: () => null,
		authorizationHeader: () => null,
		ensureReady: vi.fn(async () => {}),
		login: vi.fn(() => {}),
		logout,
		paths: { callbackPath: "/callback", loginPath: "/login" },
		subscribe: () => () => {},
	} as unknown as ClientRuntimeAuthClientHandle["client"];

	return {
		handle: {
			source,
			client,
			dispose,
		} satisfies ClientRuntimeAuthClientHandle,
		logout,
		dispose,
	};
}

describe("createClientRuntime", () => {
	it("clears removed sources and recreates handles after api base URL changes", async () => {
		const createdHandles = new Map<string, ReturnType<typeof createHandle>[]>();
		const runtime = createClientRuntime({
			initialSettings: {
				...defaultClientSettings("http://localhost:4173"),
				enabledAuthSources: ["dex", "corp"],
				selectedAuthSource: "dex",
			},
			createAuthClient(source) {
				const entry = createHandle(source);
				const existing = createdHandles.get(source) ?? [];
				existing.push(entry);
				createdHandles.set(source, existing);
				return entry.handle;
			},
		});

		await runtime.ensureReady();

		const initialDexHandle = createdHandles.get("dex")?.[0];
		const initialCorpHandle = createdHandles.get("corp")?.[0];
		expect(initialDexHandle).toBeDefined();
		expect(initialCorpHandle).toBeDefined();

		await runtime.updateSettings({
			...runtime.getSnapshot().settings,
			enabledAuthSources: ["dex"],
			selectedAuthSource: "dex",
		});

		expect(initialCorpHandle?.logout).toHaveBeenCalledTimes(1);
		expect(initialCorpHandle?.dispose).toHaveBeenCalledTimes(1);
		expect(runtime.getAuthClient("corp")).toBeNull();

		await runtime.updateSettings({
			...runtime.getSnapshot().settings,
			apiBaseUrl: "http://localhost:9999",
		});

		expect(initialDexHandle?.logout).toHaveBeenCalledTimes(1);
		expect(initialDexHandle?.dispose).toHaveBeenCalledTimes(1);
		expect(runtime.getAuthClient("dex")).toBeNull();

		await runtime.ensureReady();

		expect(createdHandles.get("dex")?.length).toBe(2);
		expect(runtime.getAuthClient("dex")).not.toBe(
			initialDexHandle?.handle.client,
		);
		runtime.dispose();
	});
});
