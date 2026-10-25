export const AMAGI_DEFAULT_OIDC_SOURCE = "default";

export interface AmagiAuthRoutePaths {
	loginPath: string;
	callbackPath: string;
	refreshPath: string;
	metadataRedeemPath: string;
	userInfoPath: string;
}

export function createAmagiAuthRoutePaths(options: {
	oidcSource?: string;
}): AmagiAuthRoutePaths {
	const oidcSource = normalizeOidcSource(options.oidcSource);
	return {
		loginPath: `/api/v1/auth/token-set/oidc/source/${oidcSource}/start`,
		callbackPath: `/auth/token-set/oidc/source/${oidcSource}/callback`,
		refreshPath: `/api/v1/auth/token-set/oidc/source/${oidcSource}/refresh`,
		metadataRedeemPath: `/api/v1/auth/token-set/oidc/source/${oidcSource}/metadata/redeem`,
		userInfoPath: `/api/v1/auth/token-set/oidc/source/${oidcSource}/user-info`,
	};
}

export function normalizeOidcSource(value: string | undefined): string {
	const trimmed = value?.trim();
	return trimmed ? trimmed : AMAGI_DEFAULT_OIDC_SOURCE;
}
