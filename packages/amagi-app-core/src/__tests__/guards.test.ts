import {
	AuthSourceSessionStatus,
	type ClientRuntime,
	type ClientRuntimeSnapshot,
	ConnectionStatus,
	defaultClientSettings,
} from "@ethaxon/amagi-auth-client";
import { describe, expect, it, vi } from "vitest";
import {
	redirectAuthenticatedUsers,
	requireAuthenticatedRoute,
} from "../infra/auth/guards";
import {
	AppCoreAuthenticatedHomePath,
	createAppCoreInjector,
} from "../infra/host";

function createSnapshot(
	overrides: Partial<ClientRuntimeSnapshot> = {},
): ClientRuntimeSnapshot {
	return {
		settings: {
			...defaultClientSettings("http://127.0.0.1:7800"),
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
		},
		meta: null,
		connectionStatus: ConnectionStatus.Unknown,
		connectionMessage: null,
		sessions: {},
		currentAuthSelection: null,
		...overrides,
	};
}

function createRuntimeHarness(snapshot: ClientRuntimeSnapshot) {
	const refreshMeta = vi.fn(async () => null);
	const ensureReady = vi.fn(async () => {});
	const runtime: ClientRuntime = {
		getSnapshot: () => snapshot,
		subscribe: () => () => {},
		getAuthClient: () => null,
		authorizationHeader: () => null,
		updateSettings: async () => {},
		selectSource: () => {},
		refreshMeta,
		ensureReady,
		login: async () => {},
		logout: async () => {},
		dispose: () => {},
	};

	return {
		runtime,
		refreshMeta,
		ensureReady,
	};
}

describe("AppCore auth guards", () => {
	it("redirects authenticated users to the configured host home", async () => {
		const snapshot = createSnapshot({
			currentAuthSelection: "default",
			sessions: {
				default: {
					source: "default",
					displayName: "Default",
					status: AuthSourceSessionStatus.Authenticated,
					subject: "user-1",
					message: null,
					authorizationHeader: "Bearer token",
				},
			},
		});
		const { runtime, refreshMeta, ensureReady } =
			createRuntimeHarness(snapshot);
		const injector = createAppCoreInjector({
			clientRuntime: runtime,
			hostConfig: {
				authenticatedHomePath: AppCoreAuthenticatedHomePath.Sync,
			},
		});

		await expect(redirectAuthenticatedUsers(injector)).resolves.toBe("/sync");
		expect(refreshMeta).toHaveBeenCalledOnce();
		expect(ensureReady).toHaveBeenCalledOnce();
	});

	it("sends protected routes to client settings when the client is not configured", async () => {
		const snapshot = createSnapshot({
			settings: defaultClientSettings(""),
		});
		const { runtime } = createRuntimeHarness(snapshot);
		const injector = createAppCoreInjector({ clientRuntime: runtime });

		await expect(requireAuthenticatedRoute(injector)).resolves.toBe(
			"/client-settings",
		);
	});

	it("sends configured but unauthenticated users back to welcome", async () => {
		const { runtime } = createRuntimeHarness(createSnapshot());
		const injector = createAppCoreInjector({ clientRuntime: runtime });

		await expect(requireAuthenticatedRoute(injector)).resolves.toBe("/welcome");
	});

	it("allows configured authenticated users through protected routes", async () => {
		const snapshot = createSnapshot({
			currentAuthSelection: "default",
			sessions: {
				default: {
					source: "default",
					displayName: "Default",
					status: AuthSourceSessionStatus.Authenticated,
					subject: "user-1",
					message: null,
					authorizationHeader: "Bearer token",
				},
			},
		});
		const { runtime } = createRuntimeHarness(snapshot);
		const injector = createAppCoreInjector({ clientRuntime: runtime });

		await expect(requireAuthenticatedRoute(injector)).resolves.toBeNull();
	});
});
