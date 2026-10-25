use snafu::Snafu;

pub type VaultAuthResult<T> = Result<T, VaultAuthError>;

#[derive(Debug, Snafu)]
pub enum VaultAuthError {
    #[snafu(display("vault authentication database is unavailable"))]
    DatabaseUnavailable,
    #[snafu(display("vault authentication database operation failed during {action}"))]
    DatabaseQuery { action: &'static str },
    #[snafu(display("could not encode WebAuthn data"))]
    Encoding,
    #[snafu(display("could not start the WebAuthn ceremony"))]
    ChallengeGeneration,
    #[snafu(display(
        "WebAuthn challenge expired, was already used, or did not match this request"
    ))]
    ChallengeExpired,
    #[snafu(display("WebAuthn credential verification failed"))]
    VerificationFailed,
    #[snafu(display("this origin is not allowed for WebAuthn passkeys"))]
    OriginNotAllowed,
    #[snafu(display("no registered passkey is available for this origin"))]
    PasskeyOriginIncompatible,
    #[snafu(display("passkey nickname must be at most 120 characters"))]
    InvalidNickname,
    #[snafu(display("WebAuthn credential was not found"))]
    CredentialNotFound,
    #[snafu(display("vault library was not found"))]
    LibraryNotFound,
    #[snafu(display("register a passkey before starting WebAuthn authentication"))]
    PasskeyRequired,
    #[snafu(display("verify an existing vault factor before modifying passkeys"))]
    PasskeyStepUpRequired,
    #[snafu(display("verify an existing vault factor before changing authenticator settings"))]
    VaultStepUpRequired,
    #[snafu(display("authenticator app (TOTP) is not enabled for this account"))]
    TotpRequired,
    #[snafu(display("authenticator app (TOTP) is already enabled for this account"))]
    TotpAlreadyEnabled,
    #[snafu(display("TOTP setup expired, was already used, or did not match this request"))]
    TotpSetupExpired,
    #[snafu(display("authenticator code or recovery code was not accepted"))]
    TotpVerificationFailed,
    #[snafu(display("too many failed authenticator attempts; try again later"))]
    TotpRateLimited,
    #[snafu(display("provide either a 6-digit authenticator code or a recovery code"))]
    InvalidTotpInput,
}

impl VaultAuthError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::DatabaseUnavailable => "database_unavailable",
            Self::DatabaseQuery { .. } => "database_query_failed",
            Self::Encoding => "webauthn_encoding_failed",
            Self::ChallengeGeneration => "webauthn_challenge_generation_failed",
            Self::ChallengeExpired => "webauthn_challenge_expired",
            Self::VerificationFailed => "webauthn_verification_failed",
            Self::OriginNotAllowed => "webauthn_origin_not_allowed",
            Self::PasskeyOriginIncompatible => "passkey_origin_incompatible",
            Self::InvalidNickname | Self::InvalidTotpInput => "invalid_request",
            Self::CredentialNotFound => "webauthn_credential_not_found",
            Self::LibraryNotFound => "library_not_found",
            Self::PasskeyRequired => "passkey_required",
            Self::PasskeyStepUpRequired => "passkey_step_up_required",
            Self::VaultStepUpRequired => "vault_step_up_required",
            Self::TotpRequired => "totp_required",
            Self::TotpAlreadyEnabled => "totp_already_enabled",
            Self::TotpSetupExpired => "totp_setup_expired",
            Self::TotpVerificationFailed => "totp_verification_failed",
            Self::TotpRateLimited => "totp_rate_limited",
        }
    }

    pub fn http_status_code(&self) -> u16 {
        match self {
            Self::ChallengeExpired
            | Self::InvalidNickname
            | Self::TotpSetupExpired
            | Self::InvalidTotpInput => 400,
            Self::VerificationFailed | Self::TotpVerificationFailed => 401,
            Self::OriginNotAllowed | Self::PasskeyStepUpRequired | Self::VaultStepUpRequired => 403,
            Self::CredentialNotFound | Self::LibraryNotFound => 404,
            Self::PasskeyRequired
            | Self::PasskeyOriginIncompatible
            | Self::TotpRequired
            | Self::TotpAlreadyEnabled => 409,
            Self::TotpRateLimited => 429,
            Self::DatabaseQuery { .. } | Self::Encoding | Self::ChallengeGeneration => 500,
            Self::DatabaseUnavailable => 503,
        }
    }
}
