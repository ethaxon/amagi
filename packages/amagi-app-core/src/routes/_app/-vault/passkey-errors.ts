import { AppCoreVaultErrorCode, apiErrorCode } from "../../../api-client";
import type { SimpleMessageKey, Translate } from "../../../i18n";

const errorMessages: Record<string, SimpleMessageKey> = {
	[AppCoreVaultErrorCode.PasskeyRequired]:
		"vault.registerPasskeyFirstWhatUnlocks",
	[AppCoreVaultErrorCode.PasskeyOriginIncompatible]:
		"vault.passkeyOriginIncompatible",
	[AppCoreVaultErrorCode.OriginNotAllowed]: "vault.passkeyOriginNotAllowed",
	[AppCoreVaultErrorCode.ChallengeExpired]: "vault.requestTookTooLongExpired",
	[AppCoreVaultErrorCode.VerificationFailed]: "vault.serverDidNotAcceptPasskey",
	[AppCoreVaultErrorCode.StepUpRequired]: "vault.confirmPasskeyAlreadyHaveThen",
	[AppCoreVaultErrorCode.VaultStepUpRequired]: "vault.totpStepUpRequired",
	[AppCoreVaultErrorCode.TotpVerificationFailed]:
		"vault.totpVerificationFailed",
	[AppCoreVaultErrorCode.TotpRateLimited]: "vault.totpRateLimited",
	[AppCoreVaultErrorCode.TotpSetupExpired]: "vault.totpSetupExpired",
	// Names of the browser's own failures.
	NotAllowedError: "vault.passkeyRequestCancelledOrTimed",
	InvalidStateError: "vault.deviceAlreadyPasskeyAccount",
	SecurityError: "vault.passkeysServerDoNotWork",
};

export function describePasskeyError(error: unknown, t: Translate): string {
	if (!(error instanceof Error)) {
		return String(error);
	}
	const message = errorMessages[apiErrorCode(error) ?? error.name];
	return message ? t(message) : error.message;
}
