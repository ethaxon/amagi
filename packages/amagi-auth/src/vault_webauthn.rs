use std::time::Duration;

use amagi_config::{ApiServerConfig, CompiledWebAuthnPolicy, ConfigResult, parse_webauthn_origin};
use serde_json::Value;
use url::Url;
use uuid::Uuid;
use webauthn_rs::prelude::{
    AuthenticationResult, Credential, CredentialID, Passkey, PublicKeyCredential,
    RegisterPublicKeyCredential,
};
use webauthn_rs_core::{
    WebauthnCore,
    proto::{
        AttestationConveyancePreference, AuthenticationState, COSEAlgorithm, CredProtect,
        CredentialProtectionPolicy, RegistrationState, RequestRegistrationExtensions,
        UserVerificationPolicy,
    },
};

use crate::{
    VaultAuthError, VaultAuthResult, WebAuthnAvailabilityView, WebAuthnRpMode,
    WebAuthnUnavailableReason,
};

const DEFAULT_AUTHENTICATOR_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone)]
pub(crate) struct WebAuthnOriginPolicy {
    pub primary_rp_id: String,
    pub primary_rp_origin: String,
    pub primary_rp_url: Url,
    pub rp_name: String,
    policy: CompiledWebAuthnPolicy,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CallerOrigin {
    pub url: Url,
    pub normalized: String,
    pub is_extension: bool,
    implicit: bool,
}

#[derive(Debug, Clone)]
pub(crate) struct ResolvedRpCeremony {
    pub rp_id: String,
    pub origin: String,
    pub mode: WebAuthnRpMode,
    pub omit_rp_id_in_challenge: bool,
    implicit: bool,
    core: WebauthnCore,
}

impl CallerOrigin {
    pub(crate) fn native_rp_id(&self, policy: &WebAuthnOriginPolicy) -> Option<String> {
        if self.is_extension {
            // Chromium and WebExtension authenticators hash the full extension origin
            // (`chrome-extension://<id>` / `moz-extension://<uuid>`) as `rpIdHash`.
            return Some(self.normalized.clone());
        }
        if matches!(self.url.scheme(), "android" | "ios")
            || policy.policy.webcredentials(&self.normalized)
        {
            return Some(policy.primary_rp_id.clone());
        }
        let host = self.url.host_str()?;
        if is_effective_domain_match(host, &policy.primary_rp_id) {
            Some(policy.primary_rp_id.clone())
        } else {
            Some(host.to_ascii_lowercase())
        }
    }
}

impl WebAuthnOriginPolicy {
    pub(crate) fn from_config(config: &ApiServerConfig) -> ConfigResult<Self> {
        config.vault.webauthn()?;
        let w = &config.vault.webauthn;
        let (primary_rp_url, primary_rp_origin) =
            parse_webauthn_origin(&w.rp_origin, "vault.webauthn.rp_origin")?;
        Ok(Self {
            primary_rp_url,
            primary_rp_origin,
            primary_rp_id: w.rp_id.clone(),
            rp_name: w.rp_name.clone(),
            policy: config.compile_webauthn_policy()?,
        })
    }
    pub(crate) fn finish_ceremony(
        &self,
        pending: &ResolvedRpCeremony,
        bytes: &[u8],
    ) -> VaultAuthResult<ResolvedRpCeremony> {
        #[derive(serde::Deserialize)]
        struct ClientData {
            origin: String,
        }
        let data: ClientData =
            serde_json::from_slice(bytes).map_err(|_| VaultAuthError::VerificationFailed)?;
        // Some authenticators serialize HTTP origins as URLs with an empty root path.
        let origin = if data.origin.starts_with("https://") || data.origin.starts_with("http://") {
            data.origin.strip_suffix('/').unwrap_or(&data.origin)
        } else {
            &data.origin
        };
        let caller = self.resolve_caller_origin(Some(origin))?;
        let allowed = if caller.url.scheme() == "moz-extension" {
            self.policy
                .firefox_pair(&pending.origin, &caller.normalized)
        } else {
            caller.normalized == pending.origin
                || self
                    .policy
                    .android_pair(&pending.origin, &caller.normalized)
                || pending.implicit
                    && (matches!(caller.url.scheme(), "android" | "ios")
                        || self.policy.webcredentials(&caller.normalized))
        };
        if !allowed {
            return Err(VaultAuthError::OriginNotAllowed);
        }
        self.registration_ceremony(&caller, pending.mode)
    }
    pub(crate) fn resolve_caller_origin(
        &self,
        raw_origin: Option<&str>,
    ) -> VaultAuthResult<CallerOrigin> {
        let Some(raw) = raw_origin else {
            return Ok(CallerOrigin {
                url: self.primary_rp_url.clone(),
                normalized: self.primary_rp_origin.clone(),
                is_extension: false,
                implicit: true,
            });
        };
        let (url, normalized) =
            parse_webauthn_origin(raw, "origin").map_err(|_| VaultAuthError::OriginNotAllowed)?;
        let is_extension = is_extension_scheme(url.scheme());
        if !self.policy.allows(&normalized) {
            return Err(VaultAuthError::OriginNotAllowed);
        }
        Ok(CallerOrigin {
            url,
            normalized,
            is_extension,
            implicit: false,
        })
    }

    pub(crate) fn evaluate_availability(
        &self,
        cred_rp_id: &str,
        cred_origin: &str,
        raw_caller_origin: Option<&str>,
    ) -> WebAuthnAvailabilityView {
        let Ok(caller) = self.resolve_caller_origin(raw_caller_origin) else {
            return WebAuthnAvailabilityView {
                available: false,
                match_mode: None,
                unavailable_reason: Some(WebAuthnUnavailableReason::OriginNotAllowed),
            };
        };
        if self.policy.firefox_pair(&caller.normalized, cred_rp_id)
            || caller.url.scheme() != "moz-extension"
                && caller
                    .native_rp_id(self)
                    .is_some_and(|native| native == cred_rp_id)
        {
            return WebAuthnAvailabilityView {
                available: true,
                match_mode: Some(WebAuthnRpMode::Origin),
                unavailable_reason: None,
            };
        }
        if caller.is_extension && cred_rp_id == self.primary_rp_id {
            return WebAuthnAvailabilityView {
                available: true,
                match_mode: Some(WebAuthnRpMode::Shared),
                unavailable_reason: None,
            };
        }
        let reason = if is_extension_origin_str(cred_origin) || is_extension_origin_str(cred_rp_id)
        {
            WebAuthnUnavailableReason::ExtensionMismatch
        } else {
            WebAuthnUnavailableReason::OriginMismatch
        };
        WebAuthnAvailabilityView {
            available: false,
            match_mode: None,
            unavailable_reason: Some(reason),
        }
    }

    pub(crate) fn registration_ceremony(
        &self,
        caller: &CallerOrigin,
        mode: WebAuthnRpMode,
    ) -> VaultAuthResult<ResolvedRpCeremony> {
        if caller.is_extension {
            match mode {
                WebAuthnRpMode::Origin => {
                    let rp_id = caller.normalized.clone();
                    let core = build_core(&self.rp_name, &rp_id, vec![caller.url.clone()]);
                    Ok(ResolvedRpCeremony {
                        rp_id,
                        origin: caller.normalized.clone(),
                        mode,
                        omit_rp_id_in_challenge: true,
                        implicit: caller.implicit,
                        core,
                    })
                }
                WebAuthnRpMode::Shared => {
                    let core =
                        build_core(&self.rp_name, &self.primary_rp_id, vec![caller.url.clone()]);
                    Ok(ResolvedRpCeremony {
                        rp_id: self.primary_rp_id.clone(),
                        origin: caller.normalized.clone(),
                        mode,
                        omit_rp_id_in_challenge: false,
                        implicit: caller.implicit,
                        core,
                    })
                }
            }
        } else {
            let native_rp_id = caller
                .native_rp_id(self)
                .ok_or(VaultAuthError::OriginNotAllowed)?;
            if mode == WebAuthnRpMode::Shared && native_rp_id != self.primary_rp_id {
                return Err(VaultAuthError::OriginNotAllowed);
            }
            let core = build_core(&self.rp_name, &native_rp_id, vec![caller.url.clone()]);
            Ok(ResolvedRpCeremony {
                rp_id: native_rp_id,
                origin: caller.normalized.clone(),
                mode: WebAuthnRpMode::Origin,
                omit_rp_id_in_challenge: false,
                implicit: caller.implicit,
                core,
            })
        }
    }

    /// Selects the Relying Party for authentication (Scheme A primary, Scheme B fallback for
    /// extensions) and returns the ceremony along with indices of compatible credentials.
    pub(crate) fn authentication_ceremony(
        &self,
        caller: &CallerOrigin,
        credential_rp_ids: &[String],
        requested_rp_id: Option<&str>,
    ) -> VaultAuthResult<(ResolvedRpCeremony, Vec<usize>)> {
        let native_rp_id = caller
            .native_rp_id(self)
            .ok_or(VaultAuthError::OriginNotAllowed)?;

        let compatible = |rp: &str| {
            if caller.url.scheme() == "moz-extension" {
                self.policy.firefox_pair(&caller.normalized, rp)
            } else {
                rp == native_rp_id
            }
        };
        let requested_rp_id = requested_rp_id
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let chosen_mode = if let Some(requested) = requested_rp_id {
            if compatible(requested) {
                WebAuthnRpMode::Origin
            } else if caller.is_extension && requested == self.primary_rp_id {
                WebAuthnRpMode::Shared
            } else {
                return Err(VaultAuthError::OriginNotAllowed);
            }
        } else if credential_rp_ids.iter().any(|rp| compatible(rp)) {
            // Scheme A takes precedence whenever a native credential exists for this origin.
            WebAuthnRpMode::Origin
        } else if caller.is_extension
            && credential_rp_ids.iter().any(|rp| rp == &self.primary_rp_id)
        {
            // Scheme B fallback: extension reuses Dashboard's shared RP ID.
            WebAuthnRpMode::Shared
        } else {
            return Err(VaultAuthError::PasskeyOriginIncompatible);
        };

        let ceremony = self.registration_ceremony(caller, chosen_mode)?;
        let matching_indices: Vec<usize> = credential_rp_ids
            .iter()
            .enumerate()
            .filter_map(|(index, rp)| {
                (if chosen_mode == WebAuthnRpMode::Origin {
                    compatible(rp) && requested_rp_id.is_none_or(|requested| requested == rp)
                } else {
                    rp == &ceremony.rp_id
                })
                .then_some(index)
            })
            .collect();
        if matching_indices.is_empty() {
            return Err(VaultAuthError::PasskeyOriginIncompatible);
        }
        Ok((ceremony, matching_indices))
    }

    pub(crate) fn effective_credential_rp_id<'a>(&'a self, stored: Option<&'a str>) -> &'a str {
        stored
            .filter(|value| !value.is_empty())
            .unwrap_or(&self.primary_rp_id)
    }

    pub(crate) fn effective_credential_origin<'a>(&'a self, stored: Option<&'a str>) -> &'a str {
        stored
            .filter(|value| !value.is_empty())
            .unwrap_or(&self.primary_rp_origin)
    }
}

impl ResolvedRpCeremony {
    pub(crate) fn start_registration(
        &self,
        user_id: Uuid,
        account_name: &str,
        exclude: Option<Vec<CredentialID>>,
    ) -> VaultAuthResult<(Value, RegistrationState)> {
        let extensions = Some(RequestRegistrationExtensions {
            cred_protect: Some(CredProtect {
                credential_protection_policy: CredentialProtectionPolicy::UserVerificationRequired,
                enforce_credential_protection_policy: Some(false),
            }),
            uvm: Some(true),
            cred_props: Some(true),
            min_pin_length: None,
            hmac_create_secret: None,
        });
        let builder = self
            .core
            .new_challenge_register_builder(user_id.as_bytes(), account_name, account_name)
            .map_err(|_| VaultAuthError::ChallengeGeneration)?
            .attestation(AttestationConveyancePreference::None)
            .credential_algorithms(COSEAlgorithm::secure_algs())
            .require_resident_key(false)
            .authenticator_attachment(None)
            .user_verification_policy(UserVerificationPolicy::Required)
            .reject_synchronised_authenticators(false)
            .exclude_credentials(exclude)
            .hints(None)
            .extensions(extensions);
        let (challenge, state) = self
            .core
            .generate_challenge_register(builder)
            .map_err(|_| VaultAuthError::ChallengeGeneration)?;
        let mut public_key =
            serde_json::to_value(challenge.public_key).map_err(|_| VaultAuthError::Encoding)?;
        if self.omit_rp_id_in_challenge
            && let Some(rp) = public_key.get_mut("rp").and_then(Value::as_object_mut)
        {
            // Browser extension pages reject `rp.id` values with `://`; omitting it makes the
            // browser bind natively to the extension origin and hash the full origin string.
            rp.remove("id");
        }
        Ok((public_key, state))
    }

    pub(crate) fn finish_registration(
        &self,
        response: &RegisterPublicKeyCredential,
        state: &RegistrationState,
    ) -> VaultAuthResult<Passkey> {
        self.core
            .register_credential(response, state, None)
            .map(Passkey::from)
            .map_err(|_| VaultAuthError::VerificationFailed)
    }

    pub(crate) fn start_authentication(
        &self,
        passkeys: &[Passkey],
    ) -> VaultAuthResult<(Value, AuthenticationState)> {
        let creds: Vec<Credential> = passkeys.iter().cloned().map(Credential::from).collect();
        let builder = self
            .core
            .new_challenge_authenticate_builder(creds, Some(UserVerificationPolicy::Required))
            .map_err(|_| VaultAuthError::ChallengeGeneration)?
            .extensions(None)
            .allow_backup_eligible_upgrade(true)
            .hints(None);
        let (challenge, state) = self
            .core
            .generate_challenge_authenticate(builder)
            .map_err(|_| VaultAuthError::ChallengeGeneration)?;
        let mut public_key =
            serde_json::to_value(challenge.public_key).map_err(|_| VaultAuthError::Encoding)?;
        if self.omit_rp_id_in_challenge
            && let Some(object) = public_key.as_object_mut()
        {
            object.remove("rpId");
        }
        Ok((public_key, state))
    }

    pub(crate) fn finish_authentication(
        &self,
        assertion: &PublicKeyCredential,
        state: &AuthenticationState,
    ) -> VaultAuthResult<AuthenticationResult> {
        self.core
            .authenticate_credential(assertion, state)
            .map_err(|_| VaultAuthError::VerificationFailed)
    }
}

fn build_core(rp_name: &str, rp_id: &str, allowed_origins: Vec<Url>) -> WebauthnCore {
    WebauthnCore::new_unsafe_experts_only(
        rp_name,
        rp_id,
        allowed_origins,
        DEFAULT_AUTHENTICATOR_TIMEOUT,
        Some(false),
        Some(false),
    )
}

fn is_extension_scheme(scheme: &str) -> bool {
    scheme.eq_ignore_ascii_case("chrome-extension") || scheme.eq_ignore_ascii_case("moz-extension")
}

fn is_extension_origin_str(value: &str) -> bool {
    value.starts_with("chrome-extension://") || value.starts_with("moz-extension://")
}

fn is_effective_domain_match(host: &str, rp_id: &str) -> bool {
    let host = host.to_ascii_lowercase();
    let rp_id = rp_id.to_ascii_lowercase();
    host == rp_id || host.ends_with(&format!(".{rp_id}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn test_policy() -> WebAuthnOriginPolicy {
        let mut c = ApiServerConfig::default();
        let w = &mut c.vault.webauthn;
        w.rp_id = "example.test".into();
        w.rp_origin = "https://dashboard.example.test".into();
        w.additional_origins=serde_json::from_value(serde_json::json!([{"type":"exact","value":"https://new.other.test"},{"type":"regex","value":"chrome-extension://[a-p]{32}"}])).unwrap();
        WebAuthnOriginPolicy::from_config(&c).unwrap()
    }
    fn verify_signed_round_trip(
        policy: &WebAuthnOriginPolicy,
        caller: &CallerOrigin,
        mode: WebAuthnRpMode,
        signed: &str,
        rp: &str,
    ) {
        use webauthn_authenticator_rs::{AuthenticatorBackend, softpasskey::SoftPasskey};

        let mut authenticator = SoftPasskey::new(true);
        let origin = Url::parse(signed).unwrap();
        let registration = policy.registration_ceremony(caller, mode).unwrap();
        let (mut options, state) = registration
            .start_registration(Uuid::new_v4(), "account", None)
            .unwrap();
        // Model the browser's implicit extension RP selection before invoking the authenticator.
        if registration.omit_rp_id_in_challenge {
            options["rp"]["id"] = rp.into();
        }
        let response = authenticator
            .perform_register(
                origin.clone(),
                serde_json::from_value(options).unwrap(),
                60000,
            )
            .unwrap();
        let verified = policy
            .finish_ceremony(&registration, &response.response.client_data_json)
            .unwrap();
        let credential = verified.finish_registration(&response, &state).unwrap();
        assert_eq!(verified.rp_id, rp);
        assert_eq!(verified.origin, signed);

        let (authentication, _) = policy
            .authentication_ceremony(caller, &[rp.into()], None)
            .unwrap();
        let (mut options, state) = authentication.start_authentication(&[credential]).unwrap();
        if authentication.omit_rp_id_in_challenge {
            options["rpId"] = rp.into();
        }
        let assertion = authenticator
            .perform_auth(origin, serde_json::from_value(options).unwrap(), 60000)
            .unwrap();
        let verified = policy
            .finish_ceremony(&authentication, &assertion.response.client_data_json)
            .unwrap();
        assert!(
            verified
                .finish_authentication(&assertion, &state)
                .unwrap()
                .user_verified()
        );
    }

    #[test]
    fn firefox_finish_binds_signed_origin_to_the_starting_client() {
        let mut config = ApiServerConfig::default();
        let uuid = "12345678-1234-1234-1234-123456789abc";
        let hash = "abcdefghijklmnop".repeat(4);
        let other_hash = "p".repeat(64);
        config.clients=serde_json::from_value(serde_json::json!({
            "firefox":{"type":"moz_extension","internal_uuid":{"type":"exact","value":uuid},"webauthn_origin_hash":{"type":"exact","value":hash}},
            "other":{"type":"moz_extension","webauthn_origin_hash":{"type":"exact","value":other_hash}}
        })).unwrap();
        config.vault.webauthn.allow_clients = vec!["firefox".into(), "other".into()];
        let policy = WebAuthnOriginPolicy::from_config(&config).unwrap();
        let http = format!("moz-extension://{uuid}");
        let signed = format!("moz-extension://{hash}");
        let caller = policy.resolve_caller_origin(Some(&http)).unwrap();
        let client_data =
            |origin: &str| serde_json::to_vec(&serde_json::json!({"origin":origin})).unwrap();
        for (mode, rp) in [
            (WebAuthnRpMode::Origin, signed.as_str()),
            (WebAuthnRpMode::Shared, "localhost"),
        ] {
            verify_signed_round_trip(&policy, &caller, mode, &signed, rp);
            let pending = policy.registration_ceremony(&caller, mode).unwrap();
            let verified = policy
                .finish_ceremony(&pending, &client_data(&signed))
                .unwrap();
            assert_eq!(verified.rp_id, rp);
            assert_eq!(verified.origin, signed);
            for wrong in [&http, &format!("moz-extension://{other_hash}")] {
                assert!(
                    policy
                        .finish_ceremony(&pending, &client_data(wrong))
                        .is_err()
                );
            }
            assert_eq!(
                policy
                    .evaluate_availability(rp, &signed, Some(&http))
                    .match_mode,
                Some(mode)
            );
            let (auth, indices) = policy
                .authentication_ceremony(&caller, &[rp.to_owned()], Some(rp))
                .unwrap();
            assert_eq!(indices, [0]);
            assert_eq!(
                policy
                    .finish_ceremony(&auth, &client_data(&signed))
                    .unwrap()
                    .rp_id,
                rp
            );
        }
    }

    #[test]
    fn native_signed_origin_can_complete_a_headerless_shared_rp_ceremony() {
        let mut config = ApiServerConfig {
            clients: serde_json::from_value(
                serde_json::json!({"android":{"type":"android_app","apk_key_hash":{"type":"any"},"webcredentials":{"origins":[{"type":"exact","value":"https://app.example"}]}}}),
            )
            .unwrap(),
            ..Default::default()
        };
        config.vault.webauthn.allow_clients.push("android".into());
        let policy = WebAuthnOriginPolicy::from_config(&config).unwrap();
        let native = format!("android:apk-key-hash:{}", "A".repeat(43));
        let data = serde_json::to_vec(&serde_json::json!({"origin":native})).unwrap();
        for origin in [
            None,
            Some(native.as_str()),
            Some("https://app.example"),
            Some("http://localhost:4174"),
        ] {
            let caller = policy.resolve_caller_origin(origin).unwrap();
            let pending = policy
                .registration_ceremony(&caller, WebAuthnRpMode::Origin)
                .unwrap();
            let result = policy.finish_ceremony(&pending, &data);
            if origin == Some("http://localhost:4174") {
                assert!(result.is_err())
            } else {
                verify_signed_round_trip(
                    &policy,
                    &caller,
                    WebAuthnRpMode::Origin,
                    &native,
                    "localhost",
                );
                let result = result.unwrap();
                assert_eq!(result.rp_id, "localhost");
                assert_eq!(result.origin, native);
            }
        }
    }
    #[test]
    fn scheme_a_takes_precedence_and_falls_back_to_scheme_b_for_extensions() {
        let policy = test_policy();
        let ext_origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
        let caller = policy.resolve_caller_origin(Some(ext_origin)).unwrap();
        assert!(caller.is_extension);

        // Both Scheme A and Scheme B exist -> Scheme A wins.
        let (ceremony, indices) = policy
            .authentication_ceremony(
                &caller,
                &["example.test".to_owned(), ext_origin.to_owned()],
                None,
            )
            .unwrap();
        assert_eq!(ceremony.mode, WebAuthnRpMode::Origin);
        assert_eq!(ceremony.rp_id, ext_origin);
        assert!(ceremony.omit_rp_id_in_challenge);
        assert_eq!(indices, vec![1]);

        // Only Dashboard Scheme B exists -> extension falls back to Scheme B.
        let (ceremony, indices) = policy
            .authentication_ceremony(&caller, &["example.test".to_owned()], None)
            .unwrap();
        assert_eq!(ceremony.mode, WebAuthnRpMode::Shared);
        assert_eq!(ceremony.rp_id, "example.test");
        assert!(!ceremony.omit_rp_id_in_challenge);
        assert_eq!(indices, vec![0]);
    }

    #[test]
    fn availability_distinguishes_origin_mismatch_and_extension_mismatch() {
        let policy = test_policy();
        let ext_a = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let ext_b = "chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

        let avail = policy.evaluate_availability(
            "example.test",
            "https://dashboard.example.test",
            Some("https://new.other.test"),
        );
        assert!(!avail.available);
        assert_eq!(
            avail.unavailable_reason,
            Some(WebAuthnUnavailableReason::OriginMismatch)
        );

        let avail = policy.evaluate_availability(ext_a, ext_a, Some(ext_b));
        assert!(!avail.available);
        assert_eq!(
            avail.unavailable_reason,
            Some(WebAuthnUnavailableReason::ExtensionMismatch)
        );

        let avail = policy.evaluate_availability(
            "example.test",
            "https://dashboard.example.test",
            Some(ext_b),
        );
        assert!(avail.available);
        assert_eq!(avail.match_mode, Some(WebAuthnRpMode::Shared));
    }
}
