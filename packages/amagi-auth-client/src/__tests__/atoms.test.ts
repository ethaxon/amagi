import { createStore } from "jotai/vanilla";
import { describe, expect, it, vi } from "vitest";

import { createClientRuntimeAtoms } from "../atoms";
import { ConnectionStatus, defaultClientSettings } from "../client-meta";
import {
	type ClientRuntimeAuthClientHandle,
	createClientRuntime,
} from "../runtime";

function fakeHandle(source: string): ClientRuntimeAuthClientHandle {
	return {
		source,
		client: {
			authorizationHeader: () => null,
			snapshot: () => null,
			ensureReady: async () => {},
			login: () => {},
			logout: async () => {},
			paths: { callbackPath: "/callback", loginPath: "/login" },
			subscribe: () => () => {},
		} as unknown as ClientRuntimeAuthClientHandle["client"],
	};
}

describe("createClientRuntimeAtoms", () => {
	it("exposes the snapshot and derived atoms via a jotai store", async () => {
		const runtime = createClientRuntime({
			initialSettings: defaultClientSettings("http://localhost:4173"),
			createAuthClient: (source) => fakeHandle(source),
		});
		const atoms = createClientRuntimeAtoms(runtime);
		const store = createStore();

		const unsubSnapshot = store.sub(atoms.snapshotAtom, () => {});
		expect(store.get(atoms.snapshotAtom).settings.apiBaseUrl).toBe(
			"http://localhost:4173",
		);
		expect(store.get(atoms.connectionStatusAtom)).toBe(
			ConnectionStatus.Unknown,
		);

		const listener = vi.fn();
		const unsubSettings = store.sub(atoms.settingsAtom, listener);
		void runtime.updateSettings({
			...runtime.getSnapshot().settings,
			apiBaseUrl: "http://localhost:9999",
			enabledAuthSources: ["dex"],
			selectedAuthSource: "dex",
		});
		await Promise.resolve();

		expect(store.get(atoms.settingsAtom).apiBaseUrl).toBe(
			"http://localhost:9999",
		);
		expect(store.get(atoms.sessionForSourceAtom("dex"))).not.toBeNull();
		expect(store.get(atoms.sessionForSourceAtom("missing"))).toBeNull();
		expect(listener).toHaveBeenCalled();

		unsubSettings();
		unsubSnapshot();
		runtime.dispose();
	});
});
