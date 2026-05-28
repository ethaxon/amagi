import { describe, expect, it, vi } from "vitest";
import {
	AppCoreAuthenticatedHomePath,
	createAppCoreInjector,
	runAppInitializers,
} from "../infra/app";
import { AuthSourceSessionStatus } from "../infra/auth";
import {
	redirectAuthenticatedUsers,
	requireAuthenticatedRoute,
	resolveAuthCallbackRedirect,
} from "../infra/auth/guards";
import { ConnectionStatus } from "../infra/endpoints";
import { defaultClientSettings } from "../infra/settings";
import { createTestHostProviders, createTestSnapshot } from "./host-fixtures";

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
					status: AuthSourceSessionStatus.Authenticated,
					subject: "user-1",
					message: null,
					authorizationHeader: "Bearer token",
				},
			},
		});
		const injector = createAppCoreInjector({
			hostProviders: createTestHostProviders({
				snapshot,
				onEnsureReady: ensureReady,
			}),
			hostConfig: {
				authenticatedHomePath: AppCoreAuthenticatedHomePath.Sync,
			},
		});
		await runAppInitializers(injector);

		const redirectPromise = redirectAuthenticatedUsers(injector);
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
		const injector = createAppCoreInjector({
			hostProviders: createTestHostProviders({ snapshot }),
		});
		await runAppInitializers(injector);

		await expect(requireAuthenticatedRoute(injector)).resolves.toBe(
			"/client-settings",
		);
	});

	it("does not wait for auth synchronization before sending unconfigured clients to settings", async () => {
		const ensureReady = vi.fn(() => new Promise<void>(() => {}));
		const injector = createAppCoreInjector({
			hostProviders: createTestHostProviders({
				snapshot: createTestSnapshot({
					settings: defaultClientSettings(""),
				}),
				onEnsureReady: ensureReady,
			}),
		});
		await runAppInitializers(injector);

		await expect(requireAuthenticatedRoute(injector)).resolves.toBe(
			"/client-settings",
		);
		expect(ensureReady).not.toHaveBeenCalled();
	});

	it("sends configured but unauthenticated users back to welcome", async () => {
		const snapshot = createTestSnapshot({
			connectionStatus: ConnectionStatus.Unreachable,
		});
		const injector = createAppCoreInjector({
			hostProviders: createTestHostProviders({ snapshot }),
		});
		await runAppInitializers(injector);

		await expect(requireAuthenticatedRoute(injector)).resolves.toBe("/welcome");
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
					status: AuthSourceSessionStatus.Authenticated,
					subject: "user-1",
					message: null,
					authorizationHeader: "Bearer token",
				},
			},
		});
		const injector = createAppCoreInjector({
			hostProviders: createTestHostProviders({ snapshot }),
		});
		await runAppInitializers(injector);

		await expect(requireAuthenticatedRoute(injector)).resolves.toBeNull();
		await expect(resolveAuthCallbackRedirect(injector)).resolves.toBe(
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
					status: AuthSourceSessionStatus.Authenticated,
					subject: "user-1",
					message: null,
					authorizationHeader: null,
				},
			},
		});
		const injector = createAppCoreInjector({
			hostProviders: createTestHostProviders({ snapshot }),
		});
		await runAppInitializers(injector);

		await expect(requireAuthenticatedRoute(injector)).resolves.toBe("/welcome");
		await expect(redirectAuthenticatedUsers(injector)).resolves.toBeNull();
		await expect(resolveAuthCallbackRedirect(injector)).resolves.toBe(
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
					status: AuthSourceSessionStatus.Authenticated,
					subject: "user-1",
					message: null,
					authorizationHeader: "   ",
				},
			},
		});
		const injector = createAppCoreInjector({
			hostProviders: createTestHostProviders({ snapshot }),
		});
		await runAppInitializers(injector);

		await expect(requireAuthenticatedRoute(injector)).resolves.toBe("/welcome");
		await expect(redirectAuthenticatedUsers(injector)).resolves.toBeNull();
		await expect(resolveAuthCallbackRedirect(injector)).resolves.toBe(
			"/welcome",
		);
	});
});
