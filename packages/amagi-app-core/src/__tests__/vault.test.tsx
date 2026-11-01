// @vitest-environment happy-dom

import { fireEvent, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	type AppCoreApi,
	type AppCoreTotpStatusView,
	type AppCoreVaultLibrarySummaryView,
	type AppCoreWebAuthnCredentialView,
	AppCoreWebAuthnRpMode,
	AppCoreWebAuthnUnavailableReason,
} from "../api-client";
import type { WebAuthnClient } from "../auth";
import { createMemoryStorageService } from "../storage";
import { renderApp, testLibrary } from "../testing/app.fixture";
import { bookmarkNode } from "../testing/bookmark.fixture";

const passkey: AppCoreWebAuthnCredentialView = {
	id: "credential-1",
	nickname: "MacBook Touch ID",
	transports: ["internal"],
	rpId: "localhost",
	origin: "http://localhost:4174",
	availability: {
		available: true,
		matchMode: AppCoreWebAuthnRpMode.Origin,
		unavailableReason: null,
	},
	createdAt: "2026-12-01T03:00:00Z",
	updatedAt: "2026-12-01T03:00:00Z",
};

const enabledTotpStatus: AppCoreTotpStatusView = {
	enabled: true,
	createdAt: "2026-12-01T02:00:00Z",
	lastUsedAt: "2026-12-01T02:30:00Z",
	recoveryCodesRemaining: 10,
	recoveryCodesTotal: 10,
};

const lockedVault: AppCoreVaultLibrarySummaryView = {
	id: "vault-1",
	kind: "vault" as const,
	name: "Private Vault",
	currentRevisionClock: 1,
	createdAt: "2026-12-01T03:00:00Z",
	updatedAt: "2026-12-01T03:00:00Z",
	unlocked: false,
	unlockSessionId: null,
	expiresAt: null,
	authMethod: null,
};

const inMinutes = (minutes: number) =>
	Temporal.Now.instant()
		.add({ minutes })
		.toString({ fractionalSecondDigits: 3 });

const unlockedVault = (minutes = 15): AppCoreVaultLibrarySummaryView => ({
	...lockedVault,
	unlocked: true,
	unlockSessionId: "session-1",
	expiresAt: inMinutes(minutes),
	authMethod: "webauthn",
});

const vaultTree = {
	library: { ...testLibrary, id: "vault-1", kind: "vault" as const },
	nodes: [
		bookmarkNode({
			id: "root",
			libraryId: "vault-1",
			parentId: null,
			nodeType: "folder",
			title: "Private",
		}),
		bookmarkNode({
			id: "secret",
			libraryId: "vault-1",
			title: "Secret plan",
			url: "https://secret.example/",
		}),
	],
};

const registration = {
	id: "AQ",
	rawId: "AQ",
	type: "public-key",
	response: { attestationObject: "Ag", clientDataJSON: "Aw", transports: [] },
	clientExtensionResults: {},
};

const assertion = {
	id: "AQ",
	rawId: "AQ",
	type: "public-key",
	response: {
		authenticatorData: "Ag",
		clientDataJSON: "Aw",
		signature: "BA",
		userHandle: null,
	},
	clientExtensionResults: {},
};

const creationOptions = {
	rp: { id: "localhost", name: "Amagi" },
	user: { id: "CQ", name: "me", displayName: "Me" },
	challenge: "AQ",
	pubKeyCredParams: [],
};
const requestOptions = { challenge: "AQ", rpId: "localhost" };

function fakeWebAuthn(overrides: Partial<WebAuthnClient> = {}) {
	return {
		isSupported: () => true,
		createCredential: vi.fn(async () => registration),
		getCredential: vi.fn(async () => assertion),
		...overrides,
	};
}

function apiError(code: string, message = code) {
	return Object.assign(new Error(message), { code });
}

function unlockingClient(expiresInMinutes = 15) {
	return {
		listVaultLibraries: async () => [lockedVault],
		listWebAuthnCredentials: async () => [passkey],
		getLibraryTree: vi.fn(async () => vaultTree),
		startVaultUnlock: vi.fn(async () => ({
			challengeId: "challenge-1",
			libraryId: "vault-1",
			rpId: "localhost",
			matchMode: AppCoreWebAuthnRpMode.Origin,
			publicKey: requestOptions,
		})),
		finishVaultUnlock: vi.fn(async () => ({
			unlockSessionId: "session-1",
			libraryId: "vault-1",
			authMethod: "webauthn",
			acr: "phr",
			amr: ["hwk", "user"],
			expiresAt: inMinutes(expiresInMinutes),
			createdAt: inMinutes(0),
		})),
		lockVaultLibrary: vi.fn(async () => ({
			libraryId: "vault-1",
			locked: true,
		})),
	} satisfies NonNullable<Parameters<typeof renderApp>[0]>["client"];
}

const passkeys = async () =>
	within(await screen.findByRole("region", { name: "Passkeys" }));

afterEach(() => {
	vi.useRealTimers();
});

describe("Vault route", () => {
	it("creates the first vault and opens it locked", async () => {
		const createVaultLibrary = vi.fn(async () => lockedVault);
		const app = await renderApp({
			path: "/vault",
			client: { createVaultLibrary },
			webAuthn: fakeWebAuthn(),
		});
		fireEvent.click(await screen.findByRole("button", { name: "New vault" }));
		fireEvent.input(await screen.findByLabelText("Vault name"), {
			target: { value: "  Private Vault " },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Create vault" }),
		);
		expect(
			await screen.findByRole("heading", { name: "“Private Vault” is locked" }),
		).toBeTruthy();
		expect(createVaultLibrary).toHaveBeenCalledWith({ name: "Private Vault" });
		expect(app.history.location.pathname).toBe("/vault/libraries/vault-1");
		await waitFor(() =>
			expect(screen.queryByLabelText("Vault name")).toBeNull(),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("keeps a failed creation in its dialog", async () => {
		await renderApp({
			path: "/vault",
			client: {
				createVaultLibrary: async () => {
					throw new Error("name is taken");
				},
			},
			webAuthn: fakeWebAuthn(),
		});
		fireEvent.click(await screen.findByRole("button", { name: "New vault" }));
		fireEvent.input(await screen.findByLabelText("Vault name"), {
			target: { value: "Private" },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Create vault" }),
		);
		expect(await screen.findByText("name is taken")).toBeTruthy();
	});

	it("registers a named passkey before a vault can be unlocked", async () => {
		const webAuthn = fakeWebAuthn();
		const startWebAuthnRegistration = vi.fn(async () => ({
			challengeId: "challenge-1",
			rpId: "localhost",
			origin: "http://localhost:4174",
			rpMode: AppCoreWebAuthnRpMode.Origin,
			publicKey: creationOptions,
		}));
		const finishWebAuthnRegistration = vi.fn(async () => passkey);
		const app = await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [lockedVault],
				startWebAuthnRegistration,
				finishWebAuthnRegistration,
			},
			webAuthn,
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Register a passkey" }),
		);
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Skip and register Passkey only",
			}),
		);
		expect(
			screen.queryByRole("button", { name: "Unlock with passkey" }),
		).toBeNull();
		fireEvent.input(await screen.findByLabelText("Nickname"), {
			target: { value: " MacBook Touch ID " },
		});
		fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
		expect(
			await screen.findByRole("button", { name: "Unlock with passkey" }),
		).toBeTruthy();
		expect((await passkeys()).getByText("MacBook Touch ID")).toBeTruthy();
		expect((await passkeys()).getByText(/this device/)).toBeTruthy();
		expect(startWebAuthnRegistration).toHaveBeenCalledWith({
			nickname: "MacBook Touch ID",
		});
		expect(webAuthn.createCredential).toHaveBeenCalledWith(creationOptions);
		expect(finishWebAuthnRegistration).toHaveBeenCalledWith({
			challengeId: "challenge-1",
			nickname: "MacBook Touch ID",
			credential: registration,
		});
		await waitFor(() => expect(screen.queryByLabelText("Nickname")).toBeNull());
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("explains a cancelled registration and sends no empty nickname", async () => {
		const startWebAuthnRegistration = vi.fn(async () => ({
			challengeId: "challenge-1",
			rpId: "localhost",
			origin: "http://localhost:4174",
			rpMode: AppCoreWebAuthnRpMode.Origin,
			publicKey: creationOptions,
		}));
		await renderApp({
			path: "/vault",
			client: { startWebAuthnRegistration },
			webAuthn: fakeWebAuthn({
				createCredential: async () => {
					throw new DOMException("denied", "NotAllowedError");
				},
			}),
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Register passkey" }),
		);
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Skip and register Passkey only",
			}),
		);
		fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
		expect(
			await screen.findByText(/passkey request was cancelled or timed out/),
		).toBeTruthy();
		expect(startWebAuthnRegistration).toHaveBeenCalledWith({});
	});

	it("has an existing passkey vouch for another one", async () => {
		const another = { ...passkey, id: "credential-2", nickname: "YubiKey" };
		const steps: string[] = [];
		const webAuthn = fakeWebAuthn({
			getCredential: vi.fn(async () => {
				steps.push("get");
				return assertion;
			}),
			createCredential: vi.fn(async () => {
				steps.push("create");
				return registration;
			}),
		});
		const startWebAuthnStepUp = vi.fn(async () => {
			steps.push("step-up/start");
			return {
				challengeId: "step-up-1",
				rpId: "localhost",
				matchMode: AppCoreWebAuthnRpMode.Origin,
				publicKey: requestOptions,
			};
		});
		const finishWebAuthnStepUp = vi.fn(async () => {
			steps.push("step-up/finish");
			return { stepUpToken: "token-1", expiresAt: inMinutes(5) };
		});
		const startWebAuthnRegistration = vi.fn(async () => {
			steps.push("register/start");
			return {
				challengeId: "challenge-1",
				rpId: "localhost",
				origin: "http://localhost:4174",
				rpMode: AppCoreWebAuthnRpMode.Origin,
				publicKey: creationOptions,
			};
		});
		const app = await renderApp({
			path: "/vault",
			client: {
				listWebAuthnCredentials: async () => [passkey],
				startWebAuthnStepUp,
				finishWebAuthnStepUp,
				startWebAuthnRegistration,
				finishWebAuthnRegistration: async () => another,
			},
			webAuthn,
		});
		// Dismiss the per-session TOTP reminder first.
		fireEvent.click(
			await screen.findByRole("button", { name: "Dismiss for this session" }),
		);
		const region = await passkeys();
		expect(await region.findByText(/asks for one of these first/)).toBeTruthy();
		fireEvent.click(region.getByRole("button", { name: "Register passkey" }));
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Skip and register Passkey only",
			}),
		);
		expect(
			await screen.findByText(/first for a passkey you already have/),
		).toBeTruthy();
		fireEvent.input(await screen.findByLabelText("Nickname"), {
			target: { value: "YubiKey" },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Verify and continue" }),
		);
		expect(await region.findByText("YubiKey")).toBeTruthy();
		expect(steps).toEqual([
			"step-up/start",
			"get",
			"step-up/finish",
			"register/start",
			"create",
		]);
		expect(webAuthn.getCredential).toHaveBeenCalledWith(requestOptions);
		expect(finishWebAuthnStepUp).toHaveBeenCalledWith({
			challengeId: "step-up-1",
			credential: assertion,
		});
		expect(startWebAuthnRegistration).toHaveBeenCalledWith({
			nickname: "YubiKey",
			stepUpToken: "token-1",
		});
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("registers nothing when the existing passkey is not confirmed", async () => {
		const startWebAuthnRegistration = vi.fn();
		const app = await renderApp({
			path: "/vault",
			client: {
				listWebAuthnCredentials: async () => [passkey],
				startWebAuthnStepUp: async () => ({
					challengeId: "step-up-1",
					rpId: "localhost",
					matchMode: AppCoreWebAuthnRpMode.Origin,
					publicKey: requestOptions,
				}),
				startWebAuthnRegistration,
			},
			webAuthn: fakeWebAuthn({
				getCredential: async () => {
					throw new DOMException("denied", "NotAllowedError");
				},
			}),
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Dismiss for this session" }),
		);
		fireEvent.click(
			await (await passkeys()).findByRole("button", {
				name: "Register passkey",
			}),
		);
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Skip and register Passkey only",
			}),
		);
		await (await passkeys()).findByText("MacBook Touch ID");
		fireEvent.click(
			await screen.findByRole("button", { name: "Verify and continue" }),
		);
		expect(
			await screen.findByText("Your existing passkey was not confirmed"),
		).toBeTruthy();
		expect(startWebAuthnRegistration).not.toHaveBeenCalled();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("verifies when only the server knows of an existing passkey", async () => {
		const startWebAuthnRegistration = vi
			.fn<AppCoreApi["startWebAuthnRegistration"]>()
			.mockRejectedValueOnce(apiError("passkey_step_up_required"))
			.mockResolvedValue({
				challengeId: "challenge-1",
				rpId: "localhost",
				origin: "http://localhost:4174",
				rpMode: AppCoreWebAuthnRpMode.Origin,
				publicKey: creationOptions,
			});
		await renderApp({
			path: "/vault",
			client: {
				listWebAuthnCredentials: async () => [],
				startWebAuthnStepUp: async () => ({
					challengeId: "step-up-1",
					rpId: "localhost",
					matchMode: AppCoreWebAuthnRpMode.Origin,
					publicKey: requestOptions,
				}),
				finishWebAuthnStepUp: async () => ({
					stepUpToken: "token-1",
					expiresAt: inMinutes(5),
				}),
				startWebAuthnRegistration,
				finishWebAuthnRegistration: async () => passkey,
			},
			webAuthn: fakeWebAuthn(),
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Register passkey" }),
		);
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Skip and register Passkey only",
			}),
		);
		fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
		expect(
			await (await passkeys()).findByText("MacBook Touch ID"),
		).toBeTruthy();
		expect(startWebAuthnRegistration.mock.calls).toEqual([
			[{}],
			[{ stepUpToken: "token-1" }],
		]);
	});

	const stepUp = () => ({
		startWebAuthnStepUp: vi.fn(async () => ({
			challengeId: "step-up-1",
			rpId: "localhost",
			matchMode: AppCoreWebAuthnRpMode.Origin,
			publicKey: requestOptions,
		})),
		finishWebAuthnStepUp: vi.fn(async () => ({
			stepUpToken: "token-1",
			expiresAt: inMinutes(5),
		})),
	});
	const askToDelete = async () =>
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Delete passkey MacBook Touch ID",
			}),
		);
	const confirmDelete = async () =>
		fireEvent.click(
			await screen.findByRole("button", { name: "Verify and delete" }),
		);

	it("deletes a passkey only after confirmation and a passkey check", async () => {
		const deleteWebAuthnCredential = vi.fn<
			AppCoreApi["deleteWebAuthnCredential"]
		>(async (id) => ({ deleted: true, id }));
		const client = stepUp();
		const webAuthn = fakeWebAuthn();
		const app = await renderApp({
			path: "/vault",
			client: {
				...client,
				listWebAuthnCredentials: async () => [passkey],
				deleteWebAuthnCredential,
			},
			webAuthn,
		});
		await askToDelete();
		expect(await screen.findByText(/This is your only passkey/)).toBeTruthy();
		expect(client.startWebAuthnStepUp).not.toHaveBeenCalled();
		await confirmDelete();
		expect(
			await (await passkeys()).findByText("No passkeys registered yet."),
		).toBeTruthy();
		expect(webAuthn.getCredential).toHaveBeenCalledWith(requestOptions);
		expect(client.finishWebAuthnStepUp).toHaveBeenCalledWith({
			challengeId: "step-up-1",
			credential: assertion,
		});
		expect(deleteWebAuthnCredential).toHaveBeenCalledWith("credential-1", {
			stepUpToken: "token-1",
		});
		await waitFor(() =>
			expect(screen.queryByText(/This is your only passkey/)).toBeNull(),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("deletes nothing when the passkey check is refused", async () => {
		const deleteWebAuthnCredential = vi.fn();
		await renderApp({
			path: "/vault",
			client: {
				...stepUp(),
				listWebAuthnCredentials: async () => [passkey],
				deleteWebAuthnCredential,
			},
			webAuthn: fakeWebAuthn({
				getCredential: async () => {
					throw new DOMException("denied", "NotAllowedError");
				},
			}),
		});
		await askToDelete();
		await confirmDelete();
		expect(
			await screen.findByText("The passkey was not confirmed"),
		).toBeTruthy();
		expect(screen.getByText(/cancelled or timed out/)).toBeTruthy();
		expect(deleteWebAuthnCredential).not.toHaveBeenCalled();
	});

	it("deletes nothing when cancelled while the browser is asking", async () => {
		let answer: (value: typeof assertion) => void = () => {};
		const deleteWebAuthnCredential = vi.fn();
		const client = stepUp();
		await renderApp({
			path: "/vault",
			client: {
				...client,
				listWebAuthnCredentials: async () => [passkey],
				deleteWebAuthnCredential,
			},
			webAuthn: fakeWebAuthn({
				getCredential: () =>
					new Promise((resolve) => {
						answer = resolve;
					}),
			}),
		});
		await askToDelete();
		await confirmDelete();
		await screen.findByRole("button", { name: "Waiting for your passkey…" });
		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		await waitFor(() =>
			expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull(),
		);
		answer(assertion);
		await waitFor(() => expect(client.finishWebAuthnStepUp).toHaveBeenCalled());
		await waitFor(() =>
			expect(
				screen
					.getByRole("button", { name: "Delete passkey MacBook Touch ID" })
					.hasAttribute("disabled"),
			).toBe(false),
		);
		expect(deleteWebAuthnCredential).not.toHaveBeenCalled();
	});

	it("explains a token the server no longer takes", async () => {
		await renderApp({
			path: "/vault",
			client: {
				...stepUp(),
				listWebAuthnCredentials: async () => [passkey],
				deleteWebAuthnCredential: async () => {
					throw apiError("passkey_step_up_required");
				},
			},
			webAuthn: fakeWebAuthn(),
		});
		await askToDelete();
		await confirmDelete();
		expect(await screen.findByText("The passkey was not deleted")).toBeTruthy();
		expect(screen.getByText(/Confirm with a passkey you already/)).toBeTruthy();
	});

	it("sends extension windows to the Dashboard to delete a passkey", async () => {
		const client = stepUp();
		const app = await renderApp({
			path: "/vault",
			client: { ...client, listWebAuthnCredentials: async () => [passkey] },
			hostConfig: { surfaceName: "Popup", passkeyChecksElsewhere: true },
			webAuthn: fakeWebAuthn(),
		});
		await askToDelete();
		expect(await screen.findByText(/Open Vault there/)).toBeTruthy();
		expect(
			screen.queryByRole("button", { name: "Verify and delete" }),
		).toBeNull();
		expect(client.startWebAuthnStepUp).not.toHaveBeenCalled();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("guides extension windows to the Dashboard to unlock or manage passkeys instead of running WebAuthn locally", async () => {
		const openExternalUrl = vi.fn();
		const listVaultLibraries = vi.fn(async () => [lockedVault]);
		const getVaultConfig = vi.fn(async () => ({
			origin: "http://localhost:4174",
			rpId: "localhost",
			rpName: "Amagi",
			callerOriginAllowed: true,
			unlockTtlSeconds: 900,
		}));
		const webAuthn = fakeWebAuthn();
		const app = await renderApp({
			path: "/vault",
			client: {
				getVaultConfig,
				listVaultLibraries,
				listWebAuthnCredentials: async () => [passkey],
			},
			hostConfig: {
				surfaceName: "Popup",
				passkeyChecksElsewhere: true,
				openExternalUrl,
			},
			webAuthn,
		});
		expect(
			(await screen.findAllByText("Use Dashboard for passkeys")).length,
		).toBeGreaterThan(0);
		expect(getVaultConfig).toHaveBeenCalledTimes(1);
		expect(getVaultConfig).toHaveBeenCalledWith({
			origin: globalThis.location.origin,
		});
		expect(
			screen.queryByRole("button", { name: "Unlock with passkey" }),
		).toBeNull();
		expect(
			screen.queryByRole("button", { name: "Register passkey" }),
		).toBeNull();

		fireEvent.click(
			await screen.findByRole("button", { name: "Open Vault in Dashboard" }),
		);
		expect(openExternalUrl).toHaveBeenCalledWith(
			"http://localhost:4174/vault/libraries/vault-1",
		);
		fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
		await waitFor(() =>
			expect(listVaultLibraries.mock.calls.length).toBeGreaterThanOrEqual(2),
		);
		expect(webAuthn.createCredential).not.toHaveBeenCalled();
		expect(webAuthn.getCredential).not.toHaveBeenCalled();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("renames and deletes an unlocked vault", async () => {
		const vault = unlockedVault();
		const updateLibrary = vi.fn<AppCoreApi["vaultLibraries"]["updateLibrary"]>(
			async (_, { name }) => ({ ...lockedVault, name }),
		);
		const deleteLibrary = vi.fn(async (id: string) => ({ deleted: true, id }));
		const app = await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [vault],
				getLibraryTree: async () => vaultTree,
				updateLibrary,
				deleteLibrary,
			},
			webAuthn: fakeWebAuthn(),
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Vault settings" }),
		);
		fireEvent.input(await screen.findByLabelText("Vault name"), {
			target: { value: "Diary" },
		});
		const rename = await screen.findByRole<HTMLButtonElement>("button", {
			name: "Rename",
		});
		await waitFor(() => expect(rename.disabled).toBe(false));
		fireEvent.click(rename);
		expect(await screen.findByRole("option", { name: "Diary" })).toBeTruthy();
		expect(updateLibrary).toHaveBeenCalledWith("vault-1", { name: "Diary" });

		fireEvent.click(
			await screen.findByRole("button", { name: "Vault settings" }),
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "Delete vault" }),
		);
		await screen.findByText(/removed\s+for good/);
		fireEvent.click(
			await screen.findByRole("button", { name: "Delete vault" }),
		);
		expect(await screen.findByText(/A locked room/)).toBeTruthy();
		expect(deleteLibrary).toHaveBeenCalledWith("vault-1");
		expect(screen.queryByText("Secret plan")).toBeNull();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("offers no settings for a locked vault, and locks when refused", async () => {
		await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [unlockedVault()],
				getLibraryTree: async () => vaultTree,
				deleteLibrary: async () => {
					throw apiError("vault_unlock_required", "vault is locked");
				},
			},
			webAuthn: fakeWebAuthn(),
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Vault settings" }),
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "Delete vault" }),
		);
		await screen.findByText(/removed\s+for good/);
		fireEvent.click(
			await screen.findByRole("button", { name: "Delete vault" }),
		);
		expect(
			await screen.findByRole("heading", { name: /is locked/ }),
		).toBeTruthy();
		expect(await screen.findByText("vault is locked")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Vault settings" })).toBeNull();
	});

	it("says when the browser has no passkeys and offers none", async () => {
		await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [lockedVault],
				listWebAuthnCredentials: async () => [passkey],
			},
			webAuthn: fakeWebAuthn({ isSupported: () => false }),
		});
		expect(
			await screen.findByText("Passkeys do not work in this window"),
		).toBeTruthy();
		expect(
			screen.queryByRole("button", { name: "Register passkey" }),
		).toBeNull();
		expect(
			screen
				.getByRole("button", { name: "Unlock with passkey" })
				.hasAttribute("disabled"),
		).toBe(true);
	});

	it("unlocks with a passkey, reuses the workspace, and locks on request", async () => {
		const client = unlockingClient();
		const webAuthn = fakeWebAuthn();
		const app = await renderApp({ path: "/vault", client, webAuthn });
		const unlock = await screen.findByRole("button", {
			name: "Unlock with passkey",
		});
		expect(client.getLibraryTree).not.toHaveBeenCalled();
		fireEvent.click(unlock);

		const list = await screen.findByRole("list", { name: "Folder contents" });
		expect(within(list).getByText("Secret plan")).toBeTruthy();
		expect(client.startVaultUnlock).toHaveBeenCalledWith("vault-1");
		expect(webAuthn.getCredential).toHaveBeenCalledWith(requestOptions);
		expect(client.finishVaultUnlock).toHaveBeenCalledWith({
			libraryId: "vault-1",
			input: { challengeId: "challenge-1", credential: assertion },
		});
		expect(screen.getByRole("timer").textContent).toMatch(/^1[45]:\d\d$/);
		expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
		expect(screen.queryByText("Import / Export")).toBeNull();

		fireEvent.click(
			screen.getByRole("button", { name: "Passkeys & authenticator" }),
		);
		expect(
			await (await passkeys()).findByText("MacBook Touch ID"),
		).toBeTruthy();
		fireEvent.click(
			screen.getByRole("button", { name: "Passkeys & authenticator" }),
		);
		expect(await screen.findByText("Secret plan")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "Lock now" }));
		expect(
			await screen.findByRole("button", { name: "Unlock with passkey" }),
		).toBeTruthy();
		expect(client.lockVaultLibrary).toHaveBeenCalledWith("vault-1");
		expect(screen.queryByText("Secret plan")).toBeNull();
		await waitFor(() =>
			expect(
				JSON.stringify(
					app.queryClient
						.getQueryCache()
						.findAll()
						.map((query) => query.state.data ?? null),
				),
			).not.toContain("Secret plan"),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("writes to the vault through the shared workspace", async () => {
		const createNode = vi.fn(async () =>
			bookmarkNode({ id: "new", libraryId: "vault-1", title: "Another" }),
		);
		await renderApp({
			path: "/vault/libraries/vault-1",
			client: {
				listVaultLibraries: async () => [unlockedVault()],
				getLibraryTree: async () => vaultTree,
				createNode,
			},
			webAuthn: fakeWebAuthn(),
		});
		fireEvent.click(await screen.findByRole("button", { name: "Add" }));
		fireEvent.input(await screen.findByLabelText("Address"), {
			target: { value: "another.example" },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Add bookmark" }),
		);
		await waitFor(() =>
			expect(createNode).toHaveBeenCalledWith(
				expect.objectContaining({ libraryId: "vault-1" }),
			),
		);
	});

	it.each([
		["webauthn_verification_failed", /did not accept this passkey/],
		["webauthn_challenge_expired", /expired\. Try again/],
		["passkey_required", /Register a passkey first/],
	])("explains %s in place and can retry", async (code, message) => {
		const client = unlockingClient();
		client.startVaultUnlock.mockRejectedValueOnce(apiError(code));
		const app = await renderApp({
			path: "/vault",
			client,
			webAuthn: fakeWebAuthn(),
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Unlock with passkey" }),
		);
		expect(await screen.findByText(message)).toBeTruthy();
		fireEvent.click(
			await screen.findByRole("button", { name: "Unlock with passkey" }),
		);
		expect(await screen.findByText("Secret plan")).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("counts down and locks itself when the time is up", async () => {
		const setInterval = vi.spyOn(globalThis, "setInterval");
		const clearInterval = vi.spyOn(globalThis, "clearInterval");
		let current = unlockedVault(1);
		const app = await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: vi.fn(async () => [current]),
				listWebAuthnCredentials: async () => [passkey],
				getLibraryTree: async () => vaultTree,
			},
			webAuthn: fakeWebAuthn(),
		});
		expect(await screen.findByText("Secret plan")).toBeTruthy();
		expect(screen.getByRole("timer").textContent).toMatch(/^(1:00|0:5\d)$/);

		const start = Temporal.Now.instant();
		const now = vi
			.spyOn(Temporal.Now, "instant")
			.mockReturnValue(start.add({ seconds: 30 }));
		await waitFor(
			() =>
				expect(screen.getByRole("timer").textContent).toMatch(/^0:(30|29)$/),
			{ timeout: 3000 },
		);
		// What the server still says cannot keep it open.
		current = { ...current };
		now.mockReturnValue(start.add({ seconds: 61 }));
		expect(
			await screen.findByRole(
				"button",
				{ name: "Unlock with passkey" },
				{ timeout: 3000 },
			),
		).toBeTruthy();
		expect(screen.queryByText("Secret plan")).toBeNull();
		const ticking = setInterval.mock.calls.findIndex(
			([, delay]) => delay === 1000,
		);
		expect(clearInterval).toHaveBeenCalledWith(
			setInterval.mock.results[ticking]?.value,
		);
		expect(app.solidDiagnostics()).toEqual([]);
		now.mockRestore();
		setInterval.mockRestore();
		clearInterval.mockRestore();
	});

	it("locks on time while the server does not answer", async () => {
		const createNode = vi.fn(async () =>
			bookmarkNode({ id: "new", libraryId: "vault-1", title: "Another" }),
		);
		const listVaultLibraries = vi
			.fn<() => Promise<AppCoreVaultLibrarySummaryView[]>>()
			.mockResolvedValueOnce([unlockedVault(1)])
			.mockReturnValue(new Promise(() => {}));
		await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries,
				listWebAuthnCredentials: async () => [passkey],
				getLibraryTree: vi
					.fn(async () => vaultTree)
					.mockResolvedValueOnce(vaultTree)
					.mockReturnValue(new Promise(() => {})),
				createNode,
			},
			webAuthn: fakeWebAuthn(),
		});
		expect(await screen.findByText("Secret plan")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Add" }));
		fireEvent.input(await screen.findByLabelText("Address"), {
			target: { value: "another.example" },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Add bookmark" }),
		);
		await waitFor(() => expect(createNode).toHaveBeenCalled());
		fireEvent.click(screen.getByRole("button", { name: "Reload" }));
		await waitFor(() => expect(listVaultLibraries).toHaveBeenCalledTimes(2));
		const advanced = Temporal.Now.instant().add({ seconds: 61 });
		const now = vi.spyOn(Temporal.Now, "instant").mockReturnValue(advanced);
		expect(
			await screen.findByRole(
				"button",
				{ name: "Unlock with passkey" },
				{ timeout: 3000 },
			),
		).toBeTruthy();
		expect(screen.queryByText("Secret plan")).toBeNull();
		now.mockRestore();
	});

	it("locks on time while its contents are still loading", async () => {
		await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [unlockedVault(1)],
				listWebAuthnCredentials: async () => [passkey],
				getLibraryTree: () => new Promise(() => {}),
			},
			webAuthn: fakeWebAuthn(),
		});
		expect(await screen.findByLabelText("Loading library")).toBeTruthy();
		const advanced = Temporal.Now.instant().add({ seconds: 61 });
		const now = vi.spyOn(Temporal.Now, "instant").mockReturnValue(advanced);
		expect(
			await screen.findByRole(
				"button",
				{ name: "Unlock with passkey" },
				{ timeout: 3000 },
			),
		).toBeTruthy();
		now.mockRestore();
	});

	it("stops ticking when the page is left", async () => {
		const setInterval = vi.spyOn(globalThis, "setInterval");
		const clearInterval = vi.spyOn(globalThis, "clearInterval");
		const app = await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [unlockedVault()],
				getLibraryTree: async () => vaultTree,
			},
			webAuthn: fakeWebAuthn(),
		});
		expect(await screen.findByText("Secret plan")).toBeTruthy();
		const ticking = setInterval.mock.calls.findIndex(
			([, delay]) => delay === 1000,
		);
		const timer = setInterval.mock.results[ticking]?.value;
		app.history.push("/spokes");
		expect(await screen.findByText("No spokes yet")).toBeTruthy();
		expect(clearInterval).toHaveBeenCalledWith(timer);
		setInterval.mockRestore();
		clearInterval.mockRestore();
	});

	it("goes back to locked when the server refuses the tree", async () => {
		const getLibraryTree = vi.fn(async () => {
			throw apiError("vault_unlock_required", "vault is locked");
		});
		const app = await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [unlockedVault()],
				listWebAuthnCredentials: async () => [passkey],
				getLibraryTree,
			},
			webAuthn: fakeWebAuthn(),
		});
		expect(
			await screen.findByRole("button", { name: "Unlock with passkey" }),
		).toBeTruthy();
		expect(getLibraryTree).toHaveBeenCalledTimes(1);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("goes back to locked when the server refuses a change", async () => {
		await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [unlockedVault()],
				listWebAuthnCredentials: async () => [passkey],
				getLibraryTree: async () => vaultTree,
				createNode: async () => {
					throw apiError("vault_unlock_required", "vault is locked");
				},
			},
			webAuthn: fakeWebAuthn(),
		});
		fireEvent.click(await screen.findByRole("button", { name: "Add" }));
		fireEvent.input(await screen.findByLabelText("Address"), {
			target: { value: "another.example" },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Add bookmark" }),
		);
		expect(
			await screen.findByRole("button", { name: "Unlock with passkey" }),
		).toBeTruthy();
	});

	it("switches between vaults, each with its own state", async () => {
		const app = await renderApp({
			path: "/vault/libraries/vault-1",
			client: {
				listVaultLibraries: async () => [
					unlockedVault(),
					{ ...lockedVault, id: "vault-2", name: "Second" },
				],
				listWebAuthnCredentials: async () => [passkey],
				getLibraryTree: async () => vaultTree,
			},
			webAuthn: fakeWebAuthn(),
		});
		expect(await screen.findByText("Secret plan")).toBeTruthy();
		fireEvent.change(screen.getByLabelText("Vault library"), {
			target: { value: "vault-2" },
		});
		expect(
			await screen.findByRole("heading", { name: "“Second” is locked" }),
		).toBeTruthy();
		expect(screen.queryByText("Secret plan")).toBeNull();
		expect(app.history.location.pathname).toBe("/vault/libraries/vault-2");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("shows failures in place and retries them", async () => {
		const listVaultLibraries = vi
			.fn<() => Promise<AppCoreVaultLibrarySummaryView[]>>()
			// Once to choose a vault on the way in, once for the page itself.
			.mockRejectedValueOnce(new Error("server is down"))
			.mockRejectedValueOnce(new Error("server is down"))
			.mockResolvedValue([lockedVault]);
		const listWebAuthnCredentials = vi
			.fn<() => Promise<AppCoreWebAuthnCredentialView[]>>()
			.mockRejectedValueOnce(new Error("passkeys are down"))
			.mockResolvedValue([passkey]);
		const app = await renderApp({
			path: "/vault",
			client: { listVaultLibraries, listWebAuthnCredentials },
			webAuthn: fakeWebAuthn(),
		});
		expect(await screen.findByText("server is down")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
		expect(await screen.findByText("passkeys are down")).toBeTruthy();
		expect(
			screen.getByRole("button", { name: "Unlock with passkey" }),
		).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
		expect(await screen.findByText("MacBook Touch ID")).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("shows per-credential available and unavailable status with reasons", async () => {
		const credentials: AppCoreWebAuthnCredentialView[] = [
			passkey,
			{
				...passkey,
				id: "cred-shared",
				nickname: "Shared Dashboard Key",
				availability: {
					available: true,
					matchMode: AppCoreWebAuthnRpMode.Shared,
					unavailableReason: null,
				},
			},
			{
				...passkey,
				id: "cred-old-domain",
				nickname: "Old Domain Key",
				rpId: "old.example.com",
				origin: "https://old.example.com",
				availability: {
					available: false,
					matchMode: null,
					unavailableReason: AppCoreWebAuthnUnavailableReason.OriginMismatch,
				},
			},
			{
				...passkey,
				id: "cred-other-ext",
				nickname: "Other Extension Key",
				rpId: "chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
				origin: "chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
				availability: {
					available: false,
					matchMode: null,
					unavailableReason: AppCoreWebAuthnUnavailableReason.ExtensionMismatch,
				},
			},
		];
		const app = await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [lockedVault],
				listWebAuthnCredentials: async () => credentials,
				getTotpStatus: async () => enabledTotpStatus,
			},
			webAuthn: fakeWebAuthn(),
		});
		const region = await passkeys();
		expect(await region.findByText("MacBook Touch ID")).toBeTruthy();
		expect(region.getByText("Available")).toBeTruthy();
		expect(region.getByText("Available (shared with Dashboard)")).toBeTruthy();
		expect(region.getAllByText("Unavailable")).toHaveLength(2);
		expect(
			region.getByText(
				"Bound to https://old.example.com, which does not match this address",
			),
		).toBeTruthy();
		expect(
			region.getByText(
				"Bound to another browser extension (chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb)",
			),
		).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("runs TOTP setup as a sidecar before Passkey registration and hands off stepUpToken", async () => {
		const webAuthn = fakeWebAuthn();
		const startTotpSetup = vi.fn(async () => ({
			setupId: "setup-1",
			secret: "JBSWY3DPEHPK3PXP",
			otpauthUri:
				"otpauth://totp/Amagi:alice@example.test?secret=JBSWY3DPEHPK3PXP&issuer=Amagi",
			issuer: "Amagi",
			accountName: "alice@example.test",
			digits: 6,
			periodSeconds: 30,
			expiresAt: inMinutes(10),
		}));
		const finishTotpSetup = vi.fn(async () => ({
			status: enabledTotpStatus,
			recoveryCodes: ["AAAA-BBBB-CCCC", "DDDD-EEEE-FFFF"],
			stepUpToken: "sidecar-step-up-token",
			stepUpExpiresAt: inMinutes(5),
		}));
		const startWebAuthnRegistration = vi.fn(async () => ({
			challengeId: "challenge-1",
			rpId: "localhost",
			origin: "http://localhost:4174",
			rpMode: AppCoreWebAuthnRpMode.Origin,
			publicKey: creationOptions,
		}));
		const finishWebAuthnRegistration = vi.fn(async () => passkey);
		const app = await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [lockedVault],
				startTotpSetup,
				finishTotpSetup,
				startWebAuthnRegistration,
				finishWebAuthnRegistration,
			},
			webAuthn,
		});

		fireEvent.click(
			await screen.findByRole("button", { name: "Register a passkey" }),
		);
		expect(
			await screen.findByRole("heading", {
				name: "Set up TOTP before adding a Passkey?",
			}),
		).toBeTruthy();
		// A stray click on the backdrop closes no vault dialog.
		expect(
			screen.queryByRole("button", { hidden: true, name: "Dismiss" }),
		).toBeNull();
		fireEvent.click(
			screen.getByRole("button", { name: "Set up TOTP first (Recommended)" }),
		);
		expect(await screen.findByText("JBSWY3DPEHPK3PXP")).toBeTruthy();
		fireEvent.input(await screen.findByLabelText("6-digit code"), {
			target: { value: "123456" },
		});
		const verifyButton = screen.getByRole("button", {
			name: "Verify and enable TOTP",
		}) as HTMLButtonElement;
		await waitFor(() => expect(verifyButton.disabled).toBe(false));
		fireEvent.click(verifyButton);
		const code = await screen.findByText("AAAA-BBBB-CCCC");
		// Shown once, so Escape must not take them away either.
		const dialog = code.closest("dialog") as HTMLDialogElement;
		expect(dialog.getAttribute("closedby")).toBe("none");
		expect(
			dialog.dispatchEvent(new Event("cancel", { cancelable: true })),
		).toBe(false);
		expect(screen.getByText("AAAA-BBBB-CCCC")).toBeTruthy();
		fireEvent.click(
			screen.getByRole("button", {
				name: "I’ve saved these codes — continue to Passkey",
			}),
		);
		fireEvent.input(await screen.findByLabelText("Nickname"), {
			target: { value: "Sidecar Key" },
		});
		fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
		await waitFor(() =>
			expect(startWebAuthnRegistration).toHaveBeenCalledWith({
				nickname: "Sidecar Key",
				stepUpToken: "sidecar-step-up-token",
			}),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("shows recommendation banner and per-session reminder modal when Passkey is enabled without TOTP", async () => {
		const storageService = createMemoryStorageService();
		const client = {
			listVaultLibraries: async () => [lockedVault],
			listWebAuthnCredentials: async () => [passkey],
		};

		// First session visit: modal pops up and strong recommendation banner is shown.
		const first = await renderApp({
			path: "/vault",
			client,
			storageService,
			webAuthn: fakeWebAuthn(),
		});
		expect(
			await screen.findByRole("heading", {
				name: "Protect your Vault against domain changes",
			}),
		).toBeTruthy();
		expect(
			await screen.findByText(
				"Strongly recommended: enable TOTP alongside Passkeys",
			),
		).toBeTruthy();
		fireEvent.click(
			screen.getByRole("button", { name: "Dismiss for this session" }),
		);
		await waitFor(() =>
			expect(
				screen.queryByRole("heading", {
					name: "Protect your Vault against domain changes",
				}),
			).toBeNull(),
		);
		expect(first.solidDiagnostics()).toEqual([]);

		// Same session (same storageService.session): modal stays dismissed, banner stays visible.
		const second = await renderApp({
			path: "/vault",
			client,
			storageService,
			webAuthn: fakeWebAuthn(),
		});
		await screen.findByText(
			"Strongly recommended: enable TOTP alongside Passkeys",
		);
		expect(
			screen.queryByRole("heading", {
				name: "Protect your Vault against domain changes",
			}),
		).toBeNull();
		expect(second.solidDiagnostics()).toEqual([]);

		// New session (fresh storageService): modal pops up again!
		const freshSession = await renderApp({
			path: "/vault",
			client,
			storageService: createMemoryStorageService(),
			webAuthn: fakeWebAuthn(),
		});
		expect(
			await screen.findByRole("heading", {
				name: "Protect your Vault against domain changes",
			}),
		).toBeTruthy();
		expect(freshSession.solidDiagnostics()).toEqual([]);
	});

	it("unlocks a locked vault with TOTP or recovery code across domains", async () => {
		const unlockVaultWithTotp = vi.fn(async () => ({
			unlockSessionId: "session-totp",
			libraryId: "vault-1",
			authMethod: "totp",
			acr: "aal2",
			amr: ["otp"],
			expiresAt: inMinutes(15),
			createdAt: inMinutes(0),
		}));
		const app = await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [lockedVault],
				listWebAuthnCredentials: async () => [
					{
						...passkey,
						origin: "https://old.example.com",
						rpId: "old.example.com",
						availability: {
							available: false,
							matchMode: null,
							unavailableReason:
								AppCoreWebAuthnUnavailableReason.OriginMismatch,
						},
					},
				],
				getTotpStatus: async () => enabledTotpStatus,
				unlockVaultWithTotp,
				getLibraryTree: async () => vaultTree,
			},
			webAuthn: fakeWebAuthn(),
		});
		fireEvent.input(await screen.findByLabelText("6-digit code"), {
			target: { value: "654321" },
		});
		const unlockButton = screen.getByRole("button", {
			name: "Unlock with authenticator",
		}) as HTMLButtonElement;
		await waitFor(() => expect(unlockButton.disabled).toBe(false));
		fireEvent.click(unlockButton);
		expect(await screen.findByText("Secret plan")).toBeTruthy();
		expect(unlockVaultWithTotp).toHaveBeenCalledWith({
			libraryId: "vault-1",
			input: { code: "654321" },
		});
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("keeps passkeys off an origin the server does not allow, leaving TOTP and Dashboard", async () => {
		const openExternalUrl = vi.fn();
		const getVaultConfig = vi.fn(async () => ({
			origin: "http://localhost:4174",
			rpId: "localhost",
			rpName: "Amagi",
			callerOriginAllowed: false,
			unlockTtlSeconds: 900,
		}));
		const unlockVaultWithTotp = vi.fn(async () => ({
			unlockSessionId: "session-totp",
			libraryId: "vault-1",
			authMethod: "totp",
			acr: "aal2",
			amr: ["otp"],
			expiresAt: inMinutes(15),
			createdAt: inMinutes(0),
		}));
		const client = unlockingClient();
		const app = await renderApp({
			path: "/vault",
			client: {
				...client,
				getVaultConfig,
				getTotpStatus: async () => enabledTotpStatus,
				unlockVaultWithTotp,
			},
			hostConfig: { surfaceName: "Popup", openExternalUrl },
			webAuthn: fakeWebAuthn(),
		});
		await waitFor(() =>
			expect(
				screen.getAllByText("Passkeys are not allowed here").length,
			).toBeGreaterThanOrEqual(2),
		);
		expect(getVaultConfig).toHaveBeenCalledWith({
			origin: globalThis.location.origin,
		});
		expect(
			screen.queryByRole("button", { name: "Unlock with passkey" }),
		).toBeNull();
		expect(
			(await passkeys()).queryByRole("button", { name: "Register passkey" }),
		).toBeNull();

		fireEvent.click(
			(await passkeys()).getByRole("button", { name: "Manage in Dashboard" }),
		);
		expect(openExternalUrl).toHaveBeenLastCalledWith(
			"http://localhost:4174/vault/libraries/vault-1",
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Open Vault in Dashboard" }),
		);
		expect(openExternalUrl).toHaveBeenCalledTimes(2);

		fireEvent.input(screen.getByLabelText("6-digit code"), {
			target: { value: "654321" },
		});
		const unlockButton = screen.getByRole("button", {
			name: "Unlock with authenticator",
		}) as HTMLButtonElement;
		await waitFor(() => expect(unlockButton.disabled).toBe(false));
		fireEvent.click(unlockButton);
		expect(await screen.findByText("Secret plan")).toBeTruthy();
		expect(client.startVaultUnlock).not.toHaveBeenCalled();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("offers TOTP but no passkey registration when a disallowed origin has no factor yet", async () => {
		const app = await renderApp({
			path: "/vault",
			client: {
				listVaultLibraries: async () => [lockedVault],
				getVaultConfig: async () => ({
					origin: "http://localhost:4174",
					rpId: "localhost",
					rpName: "Amagi",
					callerOriginAllowed: false,
					unlockTtlSeconds: 900,
				}),
			},
			webAuthn: fakeWebAuthn(),
		});
		const locked = within(
			await screen.findByRole("region", { name: "Locked vault" }),
		);
		await waitFor(() =>
			expect(locked.getByText("Passkeys are not allowed here")).toBeTruthy(),
		);
		expect(
			locked.getByRole("button", { name: "Set up authenticator app" }),
		).toBeTruthy();
		expect(
			locked.queryByRole("button", { name: "Register a passkey" }),
		).toBeNull();
		expect(app.solidDiagnostics()).toEqual([]);
	});
});

it("never renders an unlocked vault from a normal address while membership is pending", async () => {
	const area = createMemoryStorageService().session;
	const app = await renderApp({
		path: "/vault",
		viewSession: area,
		client: {
			listVaultLibraries: async () => [unlockedVault()],
			listLibraries: () => new Promise(() => {}),
			getLibraryTree: async () => vaultTree,
		},
	});
	await screen.findByRole("list", { name: "Folder contents" });
	app.history.push("/libraries/vault-1?nodeId=secret");
	await screen.findByRole("heading", { name: "Libraries", level: 1 });
	expect(screen.queryByDisplayValue("Secret plan")).toBeNull();
	expect(screen.queryByRole("list", { name: "Folder contents" })).toBeNull();
});
