//! Stateless, attenuated Macaroon capabilities for native browser resource requests.

use std::time::{SystemTime, UNIX_EPOCH};

use amagi_config::{ConfigError, ConfigResult, ResourceGrantsConfig};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use libmacaroon::{Caveat, Format, Macaroon, MacaroonKey, Verifier};
use rovo::schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use snafu::Snafu;
use uuid::Uuid;

const AUDIENCE: &str = "urn:amagi:native-resources";
const SCOPE: &str = "native-resource:read";
const PRIMARY_TTL_SECONDS: u64 = 3600;
pub const CHILD_TTL_SECONDS: u64 = 300;
const MAX_TOKEN_BYTES: usize = 4096;

#[derive(Debug, Snafu)]
pub enum ResourceGrantError {
    #[snafu(display("native resource token is invalid or expired"))]
    TokenInvalid,
}

impl ResourceGrantError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::TokenInvalid => "native_resource_token_invalid",
        }
    }

    pub fn http_status_code(&self) -> u16 {
        match self {
            Self::TokenInvalid => 401,
        }
    }
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct NativeResourceGrantRequest {}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PrimaryClaims {
    v: u8,
    kid: String,
    audience: String,
    user_id: Uuid,
    scope: String,
    issued_at: u64,
    expires_at: u64,
    child_ttl_seconds: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ResourceCaveat {
    user_id: Uuid,
    path: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WindowCaveat {
    issued_at: u64,
    expires_at: u64,
}

/// Contains bearer capability material and deliberately redacts `grant` in `Debug`.
#[derive(Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct NativeResourceGrant {
    pub grant: String,
    pub issued_at: String,
    pub expires_at: String,
    pub child_ttl_seconds: u64,
}

impl std::fmt::Debug for NativeResourceGrant {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NativeResourceGrant")
            .field("grant", &"[REDACTED]")
            .field("issued_at", &self.issued_at)
            .field("expires_at", &self.expires_at)
            .field("child_ttl_seconds", &self.child_ttl_seconds)
            .finish()
    }
}

#[derive(Clone)]
pub struct NativeResourceGrants {
    key: MacaroonKey,
    kid: String,
}

impl std::fmt::Debug for NativeResourceGrants {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NativeResourceGrants")
            .field("kid", &self.kid)
            .finish_non_exhaustive()
    }
}

fn now_epoch_seconds() -> Result<u64, ResourceGrantError> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .map_err(|_| ResourceGrantError::TokenInvalid)
}

/// Canonical logical resource path for a favicon/image asset.
pub fn canonical_asset_path(asset_id: Uuid) -> String {
    format!("assets/{asset_id}")
}

/// Validates a logical resource path independent of host or reverse-proxy prefixes.
pub fn is_valid_canonical_asset_path(path: &str) -> bool {
    let Some(raw_id) = path.strip_prefix("assets/") else {
        return false;
    };
    !raw_id.contains(['/', '\\', '\0', ':', '%'])
        && Uuid::parse_str(raw_id)
            .ok()
            .is_some_and(|parsed| parsed.to_string() == raw_id)
}

impl NativeResourceGrants {
    pub fn new(config: &ResourceGrantsConfig) -> ConfigResult<Self> {
        let key = match &config.signing_key {
            Some(encoded) => {
                let bytes: [u8; 32] = URL_SAFE_NO_PAD
                    .decode(encoded.expose_secret())
                    .ok()
                    .and_then(|bytes| bytes.try_into().ok())
                    .ok_or_else(|| ConfigError::Invalid {
                        message:
                            "resource_grants.signing_key must be 32 base64url-no-padding bytes"
                                .to_owned(),
                    })?;
                MacaroonKey::from(bytes)
            }
            None => MacaroonKey::generate_random().map_err(|_| ConfigError::Invalid {
                message: "native resource signing entropy unavailable".to_owned(),
            })?,
        };
        let bytes: &[u8] = key.as_ref();
        let digest = Sha256::digest(bytes);
        let kid: String = digest[..16]
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        Ok(Self { key, kid })
    }

    pub fn issue(&self, user_id: Uuid) -> Result<NativeResourceGrant, ResourceGrantError> {
        self.issue_at(user_id, now_epoch_seconds()?)
    }

    fn issue_at(
        &self,
        user_id: Uuid,
        issued_at: u64,
    ) -> Result<NativeResourceGrant, ResourceGrantError> {
        let expires_at = issued_at
            .checked_add(PRIMARY_TTL_SECONDS)
            .ok_or(ResourceGrantError::TokenInvalid)?;
        let claims = PrimaryClaims {
            v: 1,
            kid: self.kid.clone(),
            audience: AUDIENCE.to_owned(),
            user_id,
            scope: SCOPE.to_owned(),
            issued_at,
            expires_at,
            child_ttl_seconds: CHILD_TTL_SECONDS,
        };
        let identifier =
            serde_json::to_vec(&claims).map_err(|_| ResourceGrantError::TokenInvalid)?;
        let grant = Macaroon::create(None, &self.key, identifier)
            .and_then(|macaroon| macaroon.serialize(Format::V2JSON))
            .map_err(|_| ResourceGrantError::TokenInvalid)?;
        let stamp = |seconds: u64| {
            chrono::DateTime::from_timestamp(
                i64::try_from(seconds).map_err(|_| ResourceGrantError::TokenInvalid)?,
                0,
            )
            .map(|date| date.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
            .ok_or(ResourceGrantError::TokenInvalid)
        };
        Ok(NativeResourceGrant {
            grant,
            issued_at: stamp(issued_at)?,
            expires_at: stamp(expires_at)?,
            child_ttl_seconds: CHILD_TTL_SECONDS,
        })
    }

    pub fn verify_asset(
        &self,
        encoded: &str,
        asset_id: Uuid,
        method: &str,
    ) -> Result<Uuid, ResourceGrantError> {
        let path = canonical_asset_path(asset_id);
        self.verify_resource_at(encoded, &path, method, now_epoch_seconds()?)
    }

    fn verify_resource_at(
        &self,
        encoded: &str,
        path: &str,
        method: &str,
        now: u64,
    ) -> Result<Uuid, ResourceGrantError> {
        if encoded.len() > MAX_TOKEN_BYTES
            || !matches!(method, "GET" | "HEAD")
            || !is_valid_canonical_asset_path(path)
        {
            return Err(ResourceGrantError::TokenInvalid);
        }
        let bytes = URL_SAFE_NO_PAD
            .decode(encoded)
            .map_err(|_| ResourceGrantError::TokenInvalid)?;
        // Only the agreed V2JSON format is accepted, never auto-detected V1/V2 binary.
        if bytes.first() != Some(&b'{') {
            return Err(ResourceGrantError::TokenInvalid);
        }
        let macaroon =
            Macaroon::deserialize(bytes).map_err(|_| ResourceGrantError::TokenInvalid)?;
        if macaroon.location().is_some() || macaroon.caveats().len() != 2 {
            return Err(ResourceGrantError::TokenInvalid);
        }
        let claims: PrimaryClaims = serde_json::from_slice(macaroon.identifier())
            .map_err(|_| ResourceGrantError::TokenInvalid)?;
        if claims.v != 1
            || claims.kid != self.kid
            || claims.audience != AUDIENCE
            || claims.scope != SCOPE
            || claims.child_ttl_seconds != CHILD_TTL_SECONDS
            || claims.expires_at.checked_sub(claims.issued_at) != Some(PRIMARY_TTL_SECONDS)
            || now < claims.issued_at
            || now >= claims.expires_at
        {
            return Err(ResourceGrantError::TokenInvalid);
        }
        let predicate = |index: usize| match &macaroon.caveats()[index] {
            Caveat::FirstParty(caveat) => Ok(caveat.predicate()),
            Caveat::ThirdParty(_) => Err(ResourceGrantError::TokenInvalid),
        };
        let resource_bytes = predicate(0)?;
        let window_bytes = predicate(1)?;
        let resource: ResourceCaveat = serde_json::from_slice(
            resource_bytes
                .strip_prefix(b"resource = ")
                .ok_or(ResourceGrantError::TokenInvalid)?,
        )
        .map_err(|_| ResourceGrantError::TokenInvalid)?;
        let window: WindowCaveat = serde_json::from_slice(
            window_bytes
                .strip_prefix(b"window = ")
                .ok_or(ResourceGrantError::TokenInvalid)?,
        )
        .map_err(|_| ResourceGrantError::TokenInvalid)?;
        if resource.user_id != claims.user_id
            || resource.path != path
            || window.issued_at < claims.issued_at
            || window.expires_at > claims.expires_at
            || window
                .expires_at
                .checked_sub(window.issued_at)
                .is_none_or(|ttl| ttl == 0 || ttl > CHILD_TTL_SECONDS)
            || now < window.issued_at
            || now >= window.expires_at
        {
            return Err(ResourceGrantError::TokenInvalid);
        }
        let mut verifier = Verifier::default();
        verifier.satisfy_exact(resource_bytes);
        verifier.satisfy_exact(window_bytes);
        verifier
            .verify(&macaroon, &self.key, &[])
            .map_err(|_| ResourceGrantError::TokenInvalid)?;
        Ok(claims.user_id)
    }
}

#[cfg(test)]
mod tests {
    use amagi_config::SecretString;

    use super::*;

    const TEST_USER_ID: Uuid = Uuid::from_u128(0x0196_1234_5678_7abc_8def_0123_4567_89ab);
    const OTHER_USER_ID: Uuid = Uuid::from_u128(0x0196_1234_5678_7abc_8def_fedc_ba98_7654);
    const TEST_ASSET_ID: Uuid = Uuid::from_u128(0x0196_abcd_ef01_7234_9567_89ab_cdef_0123);
    const OTHER_ASSET_ID: Uuid = Uuid::from_u128(0x0196_abcd_ef01_7234_9567_0000_0000_0001);

    fn service() -> NativeResourceGrants {
        NativeResourceGrants::new(&ResourceGrantsConfig {
            signing_key: Some(SecretString::new(URL_SAFE_NO_PAD.encode([7u8; 32]))),
        })
        .expect("service builds")
    }

    fn attenuate(grant: &str, user_id: Uuid, path: &str, start: u64, end: u64) -> String {
        let mut macaroon = Macaroon::deserialize(grant).expect("grant deserializes");
        macaroon
            .add_first_party_caveat(format!(
                "resource = {}",
                serde_json::to_string(&ResourceCaveat {
                    user_id,
                    path: path.to_owned(),
                })
                .expect("resource serializes")
            ))
            .expect("resource caveat attaches");
        macaroon
            .add_first_party_caveat(format!(
                "window = {}",
                serde_json::to_string(&WindowCaveat {
                    issued_at: start,
                    expires_at: end,
                })
                .expect("window serializes")
            ))
            .expect("window caveat attaches");
        URL_SAFE_NO_PAD.encode(
            macaroon
                .serialize(Format::V2JSON)
                .expect("child serializes"),
        )
    }

    #[test]
    fn attenuated_grants_validate_only_one_asset_with_a_bounded_window() {
        let service = service();
        let grant = service.issue_at(TEST_USER_ID, 1_800_000_000).unwrap();
        let path = canonical_asset_path(TEST_ASSET_ID);
        let token = attenuate(
            &grant.grant,
            TEST_USER_ID,
            &path,
            1_800_000_000,
            1_800_000_300,
        );

        for method in ["GET", "HEAD"] {
            assert_eq!(
                service
                    .verify_resource_at(&token, &path, method, 1_800_000_299)
                    .unwrap(),
                TEST_USER_ID
            );
        }

        let other_path = canonical_asset_path(OTHER_ASSET_ID);
        for (check_path, method, time) in [
            (other_path.as_str(), "GET", 1_800_000_001),
            (path.as_str(), "POST", 1_800_000_001),
            (path.as_str(), "DELETE", 1_800_000_001),
            (path.as_str(), "GET", 1_799_999_999),
            (path.as_str(), "GET", 1_800_000_300),
        ] {
            assert!(
                service
                    .verify_resource_at(&token, check_path, method, time)
                    .is_err()
            );
        }

        // Window bounds violations.
        for (start, end) in [
            (1_800_000_000, 1_800_000_301),
            (1_799_999_999, 1_800_000_200),
            (1_800_003_500, 1_800_003_700),
            (1_800_000_000, 1_800_000_000),
        ] {
            let bad = attenuate(&grant.grant, TEST_USER_ID, &path, start, end);
            assert!(
                service
                    .verify_resource_at(&bad, &path, "GET", 1_800_000_001)
                    .is_err()
            );
        }

        // Forged userId inside resource caveat is rejected.
        let forged_owner = attenuate(
            &grant.grant,
            OTHER_USER_ID,
            &path,
            1_800_000_000,
            1_800_000_300,
        );
        assert!(
            service
                .verify_resource_at(&forged_owner, &path, "GET", 1_800_000_001)
                .is_err()
        );

        // Raw unattenuated parent grant cannot be used directly.
        assert!(
            service
                .verify_resource_at(
                    &URL_SAFE_NO_PAD.encode(&grant.grant),
                    &path,
                    "GET",
                    1_800_000_001,
                )
                .is_err()
        );

        // Tampered signature is rejected.
        let mut json: serde_json::Value =
            serde_json::from_slice(&URL_SAFE_NO_PAD.decode(&token).unwrap()).unwrap();
        json["s64"] = serde_json::Value::String(URL_SAFE_NO_PAD.encode([0u8; 32]));
        assert!(
            service
                .verify_resource_at(
                    &URL_SAFE_NO_PAD.encode(json.to_string()),
                    &path,
                    "GET",
                    1_800_000_001,
                )
                .is_err()
        );
    }

    #[test]
    fn reordered_extra_third_party_foreign_and_oversized_tokens_are_rejected() {
        let service = service();
        let grant = service.issue_at(TEST_USER_ID, 1_800_000_000).unwrap();
        let path = canonical_asset_path(TEST_ASSET_ID);
        let resource = format!(r#"resource = {{"userId":"{TEST_USER_ID}","path":"{path}"}}"#);
        let window = r#"window = {"issuedAt":1800000000,"expiresAt":1800000300}"#;

        for predicates in [
            vec![window, resource.as_str()],
            vec![resource.as_str(), resource.as_str()],
            vec![resource.as_str(), "unknown = true"],
            vec![resource.as_str(), window, "extra = true"],
        ] {
            let mut macaroon = Macaroon::deserialize(&grant.grant).unwrap();
            for predicate in predicates {
                macaroon.add_first_party_caveat(predicate).unwrap();
            }
            let encoded = URL_SAFE_NO_PAD.encode(macaroon.serialize(Format::V2JSON).unwrap());
            assert!(
                service
                    .verify_resource_at(&encoded, &path, "GET", 1_800_000_001)
                    .is_err()
            );
        }

        let mut third_party = Macaroon::deserialize(&grant.grant).unwrap();
        third_party.add_first_party_caveat(&resource).unwrap();
        third_party
            .add_third_party_caveat(
                "https://discharge.example",
                &MacaroonKey::from([8u8; 32]),
                window,
            )
            .unwrap();
        let encoded = URL_SAFE_NO_PAD.encode(third_party.serialize(Format::V2JSON).unwrap());
        assert!(
            service
                .verify_resource_at(&encoded, &path, "GET", 1_800_000_001)
                .is_err()
        );

        let foreign = NativeResourceGrants::new(&ResourceGrantsConfig {
            signing_key: Some(SecretString::new(URL_SAFE_NO_PAD.encode([9u8; 32]))),
        })
        .unwrap();
        let valid = attenuate(
            &grant.grant,
            TEST_USER_ID,
            &path,
            1_800_000_000,
            1_800_000_300,
        );
        assert!(
            foreign
                .verify_resource_at(&valid, &path, "GET", 1_800_000_001)
                .is_err()
        );

        assert!(
            service
                .verify_resource_at(
                    &"A".repeat(MAX_TOKEN_BYTES + 1),
                    &path,
                    "GET",
                    1_800_000_001
                )
                .is_err()
        );
    }

    #[test]
    fn canonical_path_and_debug_redaction_are_strict() {
        assert!(is_valid_canonical_asset_path(&canonical_asset_path(
            TEST_ASSET_ID
        )));
        for invalid in [
            "assets/",
            "assets/not-a-uuid",
            "assets/../0196abcd-ef01-7234-9567-89abcdef0123",
            "assets/0196ABCD-EF01-7234-9567-89ABCDEF0123",
            "/assets/0196abcd-ef01-7234-9567-89abcdef0123",
            "other/0196abcd-ef01-7234-9567-89abcdef0123",
        ] {
            assert!(!is_valid_canonical_asset_path(invalid), "{invalid}");
        }

        let service = service();
        let grant = service.issue_at(TEST_USER_ID, 1_800_000_000).unwrap();
        let grant_debug = format!("{grant:?}");
        assert!(!grant_debug.contains(&grant.grant));
        assert!(grant_debug.contains("[REDACTED]"));

        let a = NativeResourceGrants::new(&ResourceGrantsConfig::default()).unwrap();
        let b = NativeResourceGrants::new(&ResourceGrantsConfig::default()).unwrap();
        assert_ne!(a.kid, b.kid);
    }

    #[test]
    fn cross_language_hmac_vector_matches_frontend_attenuation() {
        let service = service();
        let grant = service.issue_at(TEST_USER_ID, 1_800_000_000).unwrap();
        let grant_json: serde_json::Value = serde_json::from_str(&grant.grant).unwrap();
        assert_eq!(
            grant_json["s64"],
            "MEAZ9rcaIKzc7A_2veWa3Hc3yhU4pKB6l0Kn6Z1_zXo"
        );
        let path = canonical_asset_path(TEST_ASSET_ID);
        let token = attenuate(
            &grant.grant,
            TEST_USER_ID,
            &path,
            1_800_000_000,
            1_800_000_300,
        );
        let child_json: serde_json::Value =
            serde_json::from_slice(&URL_SAFE_NO_PAD.decode(&token).unwrap()).unwrap();
        assert_eq!(
            child_json["s64"],
            "KA895EATU3GVcEh2koz74WQ4x0M_Mv49fALU8m3E90E"
        );
        assert_eq!(
            service
                .verify_resource_at(&token, &path, "GET", 1_800_000_001)
                .unwrap(),
            TEST_USER_ID
        );
    }
}
