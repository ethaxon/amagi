import { describe, expect, it, onTestFinished, vi } from "vitest";
import { AppCoreAuthenticatedHomePath, createAppContainer } from "../infra/app";
import {
	redirectAuthenticatedUsers,
	requireAuthenticatedRoute,
	resolveAuthCallbackRedirect,
} from "../infra/auth/guards";
import { ConnectionStatus } from "../infra/endpoints";
import { defaultClientSettings } from "../infra/settings";
import { createTestSnapshot, testHostOptions } from "./host-fixtures";

function createDeferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((resolvePromise) => {
		resolve = resolvePromise;
	});
	return { promise, resolve };
}

describe("AppCore auth guards", () => {
	it("redirects authenticated users after only the selected source settles", async () => {
		const defaultReady = createDeferred();
		const ensureReady = vi.fn((source: string) => {
			if (source === "default") {
				return defaultReady.promise;
			}
			return new Promise<void>(() => {});
		});
		const snapshot = createTestSnapshot({
			settings: {
				...defaultClientSettings("http://127.0.0.1:7800"),
				enabledAuthSources: ["default", "corp"],
				selectedAuthSource: "default",
			},
			connectionStatus: ConnectionStatus.Reachable,
			meta: {
				service: "amagi",
				defaultOidcSource: "default",
				oidcSources: [
					{
						source: "default",
						displayName: "Default",
						type: "oidc-token-set",
						loginPath: "/api/auth/start/default",
						configProjectionPath: "/api/auth/projection/default",
					},
					{
						source: "corp",
						displayName: "Corp",
						type: "oidc-token-set",
						loginPath: "/api/auth/start/corp",
						configProjectionPath: "/api/auth/projection/corp",
					},
				],
			},
			sessions: {
				default: {
					source: "default",
					displayName: "Default",
					subject: "user-1",
					authorizationHeader: "Bearer token",
					syncSettled: true,
					syncInFlight: false,
					loginInFlight: false,
					lastSyncError: null,
				},
			},
		});
		const container = createAppContainer({
			...testHostOptions({
				snapshot,
				onEnsureReady: ensureReady,
			}),
			hostConfig: {
				authenticatedHomePath: AppCoreAuthenticatedHomePath.Sync,
			},
		});
		onTestFinished(() => container.dispose());
		const services = await container.ready;

		const redirectPromise = redirectAuthenticatedUsers(services);
		let resolved = false;
		void redirectPromise.then(() => {
			resolved = true;
		});
		await Promise.resolve();
		expect(resolved).toBe(false);

		defaultReady.resolve();
		await expect(redirectPromise).resolves.toBe("/sync");
		expect(ensureReady).toHaveBeenCalledWith("default");
		expect(ensureReady).toHaveBeenCalledTimes(1);
	});

	it("sends protected routes to client settings when the client is not configured", async () => {
		const snapshot = createTestSnapshot({
			settings: defaultClientSettings(""),
		});
		const container = createAppContainer({
			...testHostOptions({ snapshot }),
		});
		onTestFinished(() => container.dispose());
		const services = await container.ready;

		await expect(requireAuthenticatedRoute(services)).resolves.toBe(
			"/client-settings",
		);
	});

	it("does not wait for auth synchronization before sending unconfigured clients to settings", async () => {
		const ensureReady = vi.fn(() => new Promise<void>(() => {}));
		const container = createAppContainer({
			...testHostOptions({
				snapshot: createTestSnapshot({
					settings: defaultClientSettings(""),
				}),
				onEnsureReady: ensureReady,
			}),
		});
		onTestFinished(() => container.dispose());
		const services = await container.ready;

		await expect(requireAuthenticatedRoute(services)).resolves.toBe(
			"/client-settings",
		);
		expect(ensureReady).not.toHaveBeenCalled();
	});

	it("sends configured but unauthenticated users back to welcome", async () => {
		const snapshot = createTestSnapshot({
			connectionStatus: ConnectionStatus.Unreachable,
		});
		const container = createAppContainer({
			...testHostOptions({ snapshot }),
		});
		onTestFinished(() => container.dispose());
		const services = await container.ready;

		await expect(requireAuthenticatedRoute(services)).resolves.toBe("/welcome");
	});

	it("allows configured authenticated users through protected routes", async () => {
		const snapshot = createTestSnapshot({
			connectionStatus: ConnectionStatus.Reachable,
			meta: {
				service: "amagi",
				defaultOidcSource: "default",
				oidcSources: [
					{
						source: "default",
						displayName: "Default",
						type: "oidc-token-set",
						loginPath: "/api/auth/start/default",
						configProjectionPath: "/api/auth/projection/default",
					},
				],
			},
			sessions: {
				default: {
					source: "default",
					displayName: "Default",
					subject: "user-1",
					authorizationHeader: "Bearer token",
					syncSettled: true,
					syncInFlight: false,
					loginInFlight: false,
					lastSyncError: null,
				},
			},
		});
		const container = createAppContainer({
			...testHostOptions({ snapshot }),
		});
		onTestFinished(() => container.dispose());
		const services = await container.ready;

		await expect(requireAuthenticatedRoute(services)).resolves.toBeNull();
		await expect(resolveAuthCallbackRedirect(services)).resolves.toBe(
			AppCoreAuthenticatedHomePath.Libraries,
		);
	});

	it("treats an authenticated session without authorization header as unauthenticated", async () => {
		const snapshot = createTestSnapshot({
			connectionStatus: ConnectionStatus.Reachable,
			meta: {
				service: "amagi",
				defaultOidcSource: "default",
				oidcSources: [
					{
						source: "default",
						displayName: "Default",
						type: "oidc-token-set",
						loginPath: "/api/auth/start/default",
						configProjectionPath: "/api/auth/projection/default",
					},
				],
			},
			sessions: {
				default: {
					source: "default",
					displayName: "Default",
					subject: "user-1",
					authorizationHeader: null,
					syncSettled: true,
					syncInFlight: false,
					loginInFlight: false,
					lastSyncError: null,
				},
			},
		});
		const container = createAppContainer({
			...testHostOptions({ snapshot }),
		});
		onTestFinished(() => container.dispose());
		const services = await container.ready;

		await expect(requireAuthenticatedRoute(services)).resolves.toBe("/welcome");
		await expect(redirectAuthenticatedUsers(services)).resolves.toBeNull();
		await expect(resolveAuthCallbackRedirect(services)).resolves.toBe(
			"/welcome",
		);
	});

	it("treats an authenticated session with empty-string authorization header as unauthenticated", async () => {
		const snapshot = createTestSnapshot({
			connectionStatus: ConnectionStatus.Reachable,
			meta: {
				service: "amagi",
				defaultOidcSource: "default",
				oidcSources: [
					{
						source: "default",
						displayName: "Default",
						type: "oidc-token-set",
						loginPath: "/api/auth/start/default",
						configProjectionPath: "/api/auth/projection/default",
					},
				],
			},
			sessions: {
				default: {
					source: "default",
					displayName: "Default",
					subject: "user-1",
					authorizationHeader: "   ",
					syncSettled: true,
					syncInFlight: false,
					loginInFlight: false,
					lastSyncError: null,
				},
			},
		});
		const container = createAppContainer({
			...testHostOptions({ snapshot }),
		});
		onTestFinished(() => container.dispose());
		const services = await container.ready;

		await expect(requireAuthenticatedRoute(services)).resolves.toBe("/welcome");
		await expect(redirectAuthenticatedUsers(services)).resolves.toBeNull();
		await expect(resolveAuthCallbackRedirect(services)).resolves.toBe(
			"/welcome",
		);
	});
});
