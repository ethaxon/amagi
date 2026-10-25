import {
	TokenSetClientInitializationMode,
	type TokenSetClientRegistryEntry,
	TokenSetRequirementKind,
} from "@securitydept/token-set-context-client/registry";
import { AmagiAuthClient, type CreateAmagiAuthClientOptions } from "./client";
import { normalizeOidcSource } from "./oidc";

export type AmagiAuthClientEntry = TokenSetClientRegistryEntry<AmagiAuthClient>;

export function createAmagiAuthClientEntry(
	options: CreateAmagiAuthClientOptions,
): AmagiAuthClientEntry {
	const source = normalizeOidcSource(options.oidcSource);
	return {
		meta: {
			clientKey: source,
			initialization: TokenSetClientInitializationMode.Lazy,
			requirementKind: TokenSetRequirementKind.BackendOidc,
			callbackUrl: options.defaultPostAuthRedirectUri,
			urlPatterns: [],
		},
		clientFactory: () => new AmagiAuthClient(options),
	};
}
