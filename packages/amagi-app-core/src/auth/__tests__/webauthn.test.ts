import { describe, expect, it, vi } from "vitest";
import {
	base64UrlToBuffer,
	bufferToBase64Url,
	createWebAuthnClient,
} from "../webauthn";

const bytes = (...values: number[]) => new Uint8Array(values).buffer;
const read = (value: unknown) => [...new Uint8Array(value as ArrayBuffer)];

describe("WebAuthn client", () => {
	it("round-trips base64url without padding", () => {
		for (const [buffer, text] of [
			[bytes(), ""],
			[bytes(251, 255, 191), "-_-_"],
			[bytes(1), "AQ"],
			[bytes(1, 2), "AQI"],
		] as const) {
			expect(bufferToBase64Url(buffer)).toBe(text);
			expect(read(base64UrlToBuffer(text))).toEqual(read(buffer));
		}
	});

	it("registers with decoded options and answers in JSON", async () => {
		const create = vi.fn(async (_options?: CredentialCreationOptions) => ({
			id: "AQI",
			rawId: bytes(1, 2),
			type: "public-key",
			getClientExtensionResults: () => ({ credProps: { rk: true } }),
			response: {
				attestationObject: bytes(3),
				clientDataJSON: bytes(4),
				getTransports: () => ["internal"],
			},
		}));
		const client = createWebAuthnClient({
			credentials: { create, get: vi.fn() },
		});
		expect(client.isSupported()).toBe(true);
		await expect(
			client.createCredential({
				rp: { id: "localhost", name: "Amagi" },
				user: { id: "CQ", name: "me", displayName: "Me" },
				challenge: "-_-_",
				pubKeyCredParams: [{ alg: -7, type: "public-key" }],
				excludeCredentials: [{ id: "BQ", type: "public-key" }],
			}),
		).resolves.toEqual({
			id: "AQI",
			rawId: "AQI",
			type: "public-key",
			response: {
				attestationObject: "Aw",
				clientDataJSON: "BA",
				transports: ["internal"],
			},
			clientExtensionResults: { credProps: { rk: true } },
		});
		const sent = create.mock.calls[0]?.[0]?.publicKey;
		expect(read(sent?.challenge)).toEqual([251, 255, 191]);
		expect(read(sent?.user.id)).toEqual([9]);
		expect(read(sent?.excludeCredentials?.[0]?.id)).toEqual([5]);
		expect(sent?.rp).toEqual({ id: "localhost", name: "Amagi" });
	});

	it("asserts with decoded options and answers in JSON", async () => {
		const get = vi.fn(async (_options?: CredentialRequestOptions) => ({
			id: "AQ",
			rawId: bytes(1),
			type: "public-key",
			getClientExtensionResults: () => ({}),
			response: {
				authenticatorData: bytes(2),
				clientDataJSON: bytes(3),
				signature: bytes(4),
				userHandle: null,
			},
		}));
		const client = createWebAuthnClient({
			credentials: { create: vi.fn(), get },
		});
		await expect(
			client.getCredential({
				challenge: "AQ",
				rpId: "localhost",
				allowCredentials: [
					{ id: "BQ", type: "public-key", transports: ["usb"] },
				],
			}),
		).resolves.toEqual({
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
		});
		const sent = get.mock.calls[0]?.[0]?.publicKey;
		expect(read(sent?.allowCredentials?.[0]?.id)).toEqual([5]);
		expect(sent?.allowCredentials?.[0]?.transports).toEqual(["usb"]);
	});

	it("says so where there are no passkeys", async () => {
		// Node has no `PublicKeyCredential`.
		const client = createWebAuthnClient({ credentials: null });
		expect(client.isSupported()).toBe(false);
		await expect(client.getCredential({ challenge: "AQ" })).rejects.toThrow(
			"cannot use passkeys",
		);
	});
});
