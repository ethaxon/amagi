/** The vault error codes the UI answers with more than the server's message. */
export const AppCoreVaultErrorCode = {
	PasskeyRequired: "passkey_required",
	PasskeyOriginIncompatible: "passkey_origin_incompatible",
	OriginNotAllowed: "webauthn_origin_not_allowed",
	ChallengeExpired: "webauthn_challenge_expired",
	VerificationFailed: "webauthn_verification_failed",
	UnlockRequired: "vault_unlock_required",
	StepUpRequired: "passkey_step_up_required",
	VaultStepUpRequired: "vault_step_up_required",
	TotpRequired: "totp_required",
	TotpAlreadyEnabled: "totp_already_enabled",
	TotpSetupExpired: "totp_setup_expired",
	TotpVerificationFailed: "totp_verification_failed",
	TotpRateLimited: "totp_rate_limited",
} as const;

export type AppCoreVaultErrorCode =
	(typeof AppCoreVaultErrorCode)[keyof typeof AppCoreVaultErrorCode];

/** Refusals that keep the last one of something in place. */
export const AppCoreLastOneErrorCode = {
	NormalLibrary: "last_normal_library",
	EnabledManualProfile: "last_enabled_manual_profile",
} as const;

export type AppCoreLastOneErrorCode =
	(typeof AppCoreLastOneErrorCode)[keyof typeof AppCoreLastOneErrorCode];

export const AppCoreEnrichmentErrorCode = {
	VaultDisabled: "vault_enrichment_disabled",
	UrlBlocked: "enrichment_url_blocked",
	FetchFailed: "enrichment_fetch_failed",
} as const;

export type AppCoreEnrichmentErrorCode =
	(typeof AppCoreEnrichmentErrorCode)[keyof typeof AppCoreEnrichmentErrorCode];

/** The API client preserves the server error code. */
export function apiErrorCode(error: unknown): string | null {
	return error instanceof Error &&
		"code" in error &&
		typeof error.code === "string"
		? error.code
		: null;
}

export function isVaultUnlockRequired(error: unknown): boolean {
	return apiErrorCode(error) === AppCoreVaultErrorCode.UnlockRequired;
}
