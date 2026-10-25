export interface WebAuthnRegistrationJson {
	id: string;
	rawId: string;
	type: string;
	response: {
		attestationObject: string;
		clientDataJSON: string;
		transports: string[];
	};
	clientExtensionResults: AuthenticationExtensionsClientOutputs;
}

export interface WebAuthnAssertionJson {
	id: string;
	rawId: string;
	type: string;
	response: {
		authenticatorData: string;
		clientDataJSON: string;
		signature: string;
		userHandle: string | null;
	};
	clientExtensionResults: AuthenticationExtensionsClientOutputs;
}

/** Asks the browser for passkeys, in the JSON the server speaks. */
export interface WebAuthnClient {
	isSupported(): boolean;
	createCredential(
		publicKey: PublicKeyCredentialCreationOptionsJSON,
	): Promise<WebAuthnRegistrationJson>;
	getCredential(
		publicKey: PublicKeyCredentialRequestOptionsJSON,
	): Promise<WebAuthnAssertionJson>;
}

export interface CreateWebAuthnClientOptions {
	/** Pass null when passkeys are unavailable. */
	credentials: Pick<CredentialsContainer, "create" | "get"> | null;
}

export function createWebAuthnClient(
	options: CreateWebAuthnClientOptions,
): WebAuthnClient {
	const { credentials } = options;

	return {
		isSupported: () => credentials !== null,
		async createCredential(publicKey) {
			const credential = (await requireCredentials(credentials).create({
				publicKey: {
					...publicKey,
					challenge: base64UrlToBuffer(publicKey.challenge),
					user: { ...publicKey.user, id: base64UrlToBuffer(publicKey.user.id) },
					excludeCredentials: publicKey.excludeCredentials?.map(descriptor),
				} as PublicKeyCredentialCreationOptions,
			})) as PublicKeyCredential | null;
			if (!credential) {
				throw new Error("The browser returned no passkey.");
			}
			const response = credential.response as AuthenticatorAttestationResponse;
			return {
				...envelope(credential),
				response: {
					attestationObject: bufferToBase64Url(response.attestationObject),
					clientDataJSON: bufferToBase64Url(response.clientDataJSON),
					transports: response.getTransports?.() ?? [],
				},
			};
		},
		async getCredential(publicKey) {
			const credential = (await requireCredentials(credentials).get({
				publicKey: {
					...publicKey,
					challenge: base64UrlToBuffer(publicKey.challenge),
					allowCredentials: publicKey.allowCredentials?.map(descriptor),
				} as PublicKeyCredentialRequestOptions,
			})) as PublicKeyCredential | null;
			if (!credential) {
				throw new Error("The browser returned no passkey.");
			}
			const response = credential.response as AuthenticatorAssertionResponse;
			return {
				...envelope(credential),
				response: {
					authenticatorData: bufferToBase64Url(response.authenticatorData),
					clientDataJSON: bufferToBase64Url(response.clientDataJSON),
					signature: bufferToBase64Url(response.signature),
					userHandle: response.userHandle
						? bufferToBase64Url(response.userHandle)
						: null,
				},
			};
		},
	};
}

export function base64UrlToBuffer(value: string): ArrayBuffer {
	const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
	return Uint8Array.from(binary, (char) => char.charCodeAt(0)).buffer;
}

export function bufferToBase64Url(buffer: ArrayBuffer): string {
	const binary = Array.from(new Uint8Array(buffer), (byte) =>
		String.fromCharCode(byte),
	).join("");
	return btoa(binary)
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
}

/** Absent outside a secure context, as well as in browsers without WebAuthn. */
export function createWebAuthnClientForWeb(): WebAuthnClient {
	const credentials = globalThis.navigator?.credentials;
	return createWebAuthnClient({
		credentials:
			typeof globalThis.PublicKeyCredential === "function" &&
			typeof credentials?.create === "function" &&
			typeof credentials.get === "function"
				? credentials
				: null,
	});
}

function requireCredentials(
	credentials: Pick<CredentialsContainer, "create" | "get"> | null,
) {
	if (!credentials) {
		throw new Error("This browser cannot use passkeys here.");
	}
	return credentials;
}

function descriptor(entry: PublicKeyCredentialDescriptorJSON) {
	return { ...entry, id: base64UrlToBuffer(entry.id) };
}

function envelope(credential: PublicKeyCredential) {
	return {
		id: credential.id,
		rawId: bufferToBase64Url(credential.rawId),
		type: credential.type,
		clientExtensionResults: credential.getClientExtensionResults(),
	};
}
