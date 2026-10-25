use amagi_config::VaultConfig;
use rovo::schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct VaultClientConfigView {
    /// Primary Dashboard origin hosting WebAuthn passkeys and Vault unlock ceremonies.
    pub origin: String,
    /// Primary Relying Party ID for shared-mode passkeys.
    pub rp_id: String,
    /// Display name used in WebAuthn and TOTP prompts.
    pub rp_name: String,
    /// Whether the caller origin is accepted for WebAuthn ceremonies.
    pub caller_origin_allowed: bool,
    /// Default Vault unlock session lifetime in seconds.
    pub unlock_ttl_seconds: u64,
}

impl VaultClientConfigView {
    pub fn from_config(config: &VaultConfig, caller_origin_allowed: bool) -> Self {
        Self {
            origin: config.webauthn.rp_origin.clone(),
            rp_id: config.webauthn.rp_id.clone(),
            rp_name: config.webauthn.rp_name.clone(),
            caller_origin_allowed,
            unlock_ttl_seconds: config.unlock_ttl_seconds,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum WebAuthnRpMode {
    /// Bind the passkey to the caller's own origin / effective domain (Scheme A, primary).
    #[default]
    Origin,
    /// Bind the passkey to the shared Dashboard Relying Party ID (Scheme B, coexist).
    Shared,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum WebAuthnUnavailableReason {
    OriginMismatch,
    ExtensionMismatch,
    OriginNotAllowed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WebAuthnAvailabilityView {
    pub available: bool,
    pub match_mode: Option<WebAuthnRpMode>,
    pub unavailable_reason: Option<WebAuthnUnavailableReason>,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WebAuthnCredentialView {
    pub id: Uuid,
    pub nickname: Option<String>,
    pub transports: Vec<String>,
    pub rp_id: String,
    pub origin: String,
    pub availability: WebAuthnAvailabilityView,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Default, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WebAuthnRegisterStartRequest {
    pub nickname: Option<String>,
    pub step_up_token: Option<String>,
    pub rp_mode: Option<WebAuthnRpMode>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WebAuthnRegisterFinishRequest {
    pub challenge_id: Uuid,
    pub nickname: Option<String>,
    #[schemars(with = "Map<String, Value>")]
    pub credential: Value,
}

#[derive(Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WebAuthnRegisterStartResponse {
    pub challenge_id: Uuid,
    pub rp_id: String,
    pub origin: String,
    pub rp_mode: WebAuthnRpMode,
    #[schemars(with = "Map<String, Value>")]
    pub public_key: Value,
}

#[derive(Default, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WebAuthnStepUpStartRequest {
    pub rp_id: Option<String>,
}

#[derive(Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WebAuthnStepUpStartResponse {
    pub challenge_id: Uuid,
    pub rp_id: String,
    pub match_mode: WebAuthnRpMode,
    #[schemars(with = "Map<String, Value>")]
    pub public_key: Value,
}

#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WebAuthnStepUpFinishRequest {
    pub challenge_id: Uuid,
    #[schemars(with = "Map<String, Value>")]
    pub credential: Value,
}

#[derive(Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WebAuthnStepUpFinishResponse {
    pub step_up_token: String,
    pub expires_at: String,
}

#[derive(Serialize, JsonSchema)]
pub struct WebAuthnCredentialDeleteResponse {
    pub deleted: bool,
    pub id: Uuid,
}

#[derive(Default, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct VaultUnlockStartRequest {
    pub rp_id: Option<String>,
}

#[derive(Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct VaultUnlockStartResponse {
    pub challenge_id: Uuid,
    pub library_id: Uuid,
    pub rp_id: String,
    pub match_mode: WebAuthnRpMode,
    #[schemars(with = "Map<String, Value>")]
    pub public_key: Value,
}

#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct VaultUnlockFinishRequest {
    pub challenge_id: Uuid,
    #[schemars(with = "Map<String, Value>")]
    pub credential: Value,
}

#[derive(Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct VaultUnlockSessionView {
    pub unlock_session_id: Uuid,
    pub library_id: Uuid,
    pub auth_method: &'static str,
    pub acr: Option<String>,
    pub amr: Vec<String>,
    pub expires_at: String,
    pub created_at: String,
}

#[derive(Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct VaultLibraryLockResponse {
    pub library_id: Uuid,
    pub locked: bool,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TotpStatusView {
    pub enabled: bool,
    pub created_at: Option<String>,
    pub last_used_at: Option<String>,
    pub recovery_codes_remaining: usize,
    pub recovery_codes_total: usize,
}

#[derive(Default, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TotpSetupStartRequest {
    pub step_up_token: Option<String>,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TotpSetupStartResponse {
    pub setup_id: Uuid,
    pub secret: String,
    pub otpauth_uri: String,
    pub issuer: String,
    pub account_name: String,
    pub digits: u8,
    pub period_seconds: u16,
    pub expires_at: String,
}

#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TotpSetupFinishRequest {
    pub setup_id: Uuid,
    pub code: String,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TotpSetupFinishResponse {
    pub status: TotpStatusView,
    pub recovery_codes: Vec<String>,
    /// Single-use step-up token so a sidecar flow can immediately register a passkey.
    pub step_up_token: String,
    pub step_up_expires_at: String,
}

#[derive(Default, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TotpVerifyRequest {
    pub code: Option<String>,
    pub recovery_code: Option<String>,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TotpStepUpResponse {
    pub step_up_token: String,
    pub expires_at: String,
    pub method: &'static str,
    pub recovery_codes_remaining: usize,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TotpRecoveryCodesResponse {
    pub recovery_codes: Vec<String>,
    pub recovery_codes_remaining: usize,
    pub recovery_codes_total: usize,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TotpDisableResponse {
    pub disabled: bool,
}
