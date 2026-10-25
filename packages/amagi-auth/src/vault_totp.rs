use chrono::TimeDelta;
use rand::Rng;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use totp_rs::{Algorithm, Builder, Secret, Totp};

use crate::{TotpVerifyRequest, VaultAuthError, VaultAuthResult};

pub(crate) const TOTP_DIGITS: u8 = 6;
pub(crate) const TOTP_PERIOD_SECONDS: u16 = 30;
pub(crate) const TOTP_SKEW: u16 = 1;
pub(crate) const TOTP_ALGORITHM_NAME: &str = "SHA1";
pub(crate) const RECOVERY_CODE_COUNT: usize = 10;
pub(crate) const MAX_FAILED_TOTP_ATTEMPTS: i32 = 5;
pub(crate) const TOTP_LOCKOUT_DURATION: TimeDelta = TimeDelta::minutes(5);

/// Standard Crockford Base32 without I, L, O, U (32 distinct, human-readable characters).
const CROCKFORD_ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RECOVERY_SALT_LEN: usize = 16;

#[derive(Debug, Clone)]
pub(crate) struct GeneratedTotpSecret {
    pub secret_bytes: Vec<u8>,
    pub secret_base32: String,
    pub otpauth_uri: String,
    pub issuer: String,
    pub account_name: String,
}

#[derive(Debug, Clone)]
pub(crate) struct GeneratedRecoveryCode {
    pub display: String,
    pub salt: Vec<u8>,
    pub hash: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ParsedTotpCredential<'a> {
    TotpCode(String),
    RecoveryCode(&'a str),
}

pub(crate) fn generate_totp_secret(
    issuer: &str,
    account_name: &str,
) -> VaultAuthResult<GeneratedTotpSecret> {
    let issuer = sanitize_otpauth_label(issuer, "Amagi");
    let account_name = sanitize_otpauth_label(account_name, "amagi-user");
    let secret = Secret::generate();
    let secret_bytes = secret.as_bytes().to_vec();
    let secret_base32 = secret.to_base32();
    let totp = build_totp(
        &secret_bytes,
        TOTP_DIGITS,
        TOTP_PERIOD_SECONDS,
        TOTP_ALGORITHM_NAME,
        Some(&issuer),
        Some(&account_name),
    )?;
    let otpauth_uri = totp
        .to_url()
        .map_err(|_| VaultAuthError::ChallengeGeneration)?;
    Ok(GeneratedTotpSecret {
        secret_bytes,
        secret_base32,
        otpauth_uri,
        issuer,
        account_name,
    })
}

pub(crate) fn verify_totp_code(
    secret_bytes: &[u8],
    digits: u8,
    period_seconds: u16,
    algorithm: &str,
    raw_code: &str,
) -> VaultAuthResult<Option<u64>> {
    let normalized = normalize_totp_code(raw_code)?;
    let totp = build_totp(secret_bytes, digits, period_seconds, algorithm, None, None)?;
    Ok(totp.check_current(&normalized))
}

pub(crate) fn normalize_totp_code(raw: &str) -> VaultAuthResult<String> {
    let cleaned: String = raw
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect();
    if cleaned.len() != usize::from(TOTP_DIGITS) || !cleaned.bytes().all(|b| b.is_ascii_digit()) {
        return Err(VaultAuthError::InvalidTotpInput);
    }
    Ok(cleaned)
}

pub(crate) fn parse_verify_request(
    request: &TotpVerifyRequest,
) -> VaultAuthResult<ParsedTotpCredential<'_>> {
    let code = request
        .code
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let recovery = request
        .recovery_code
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    match (code, recovery) {
        (Some(code), None) => Ok(ParsedTotpCredential::TotpCode(normalize_totp_code(code)?)),
        (None, Some(recovery)) => {
            if normalize_recovery_code(recovery).len() < 8 {
                return Err(VaultAuthError::InvalidTotpInput);
            }
            Ok(ParsedTotpCredential::RecoveryCode(recovery))
        }
        _ => Err(VaultAuthError::InvalidTotpInput),
    }
}

pub(crate) fn generate_recovery_codes(count: usize) -> Vec<GeneratedRecoveryCode> {
    let mut rng = rand::rng();
    (0..count)
        .map(|_| {
            // 12 Crockford Base32 characters = 60 bits of entropy, formatted XXXX-XXXX-XXXX.
            let mut raw = [0_u8; 12];
            rng.fill_bytes(&mut raw);
            let chars: Vec<char> = raw
                .iter()
                .map(|byte| CROCKFORD_ALPHABET[(byte & 0x1f) as usize] as char)
                .collect();
            let display = format!(
                "{}-{}-{}",
                chars[0..4].iter().collect::<String>(),
                chars[4..8].iter().collect::<String>(),
                chars[8..12].iter().collect::<String>(),
            );
            let mut salt = vec![0_u8; RECOVERY_SALT_LEN];
            rng.fill_bytes(&mut salt);
            let hash = hash_recovery_code(&salt, &display);
            GeneratedRecoveryCode {
                display,
                salt,
                hash,
            }
        })
        .collect()
}

pub(crate) fn matches_recovery_code(salt: &[u8], expected_hash: &[u8], candidate: &str) -> bool {
    let computed = hash_recovery_code(salt, candidate);
    computed.as_slice().ct_eq(expected_hash).into()
}

fn hash_recovery_code(salt: &[u8], code: &str) -> Vec<u8> {
    let normalized = normalize_recovery_code(code);
    let mut hasher = Sha256::new();
    hasher.update(salt);
    hasher.update(b":");
    hasher.update(normalized.as_bytes());
    hasher.finalize().to_vec()
}

fn normalize_recovery_code(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

fn build_totp(
    secret_bytes: &[u8],
    digits: u8,
    period_seconds: u16,
    algorithm: &str,
    issuer: Option<&str>,
    account_name: Option<&str>,
) -> VaultAuthResult<Totp> {
    let algorithm = match algorithm {
        "SHA1" => Algorithm::SHA1,
        "SHA256" => Algorithm::SHA256,
        "SHA512" => Algorithm::SHA512,
        _ => return Err(VaultAuthError::Encoding),
    };
    let mut builder = Builder::new()
        .with_algorithm(algorithm)
        .with_digits(digits)
        .with_skew(TOTP_SKEW)
        .with_step_duration(u64::from(period_seconds))
        .with_secret(Secret::from(secret_bytes.to_vec()));
    if let Some(name) = account_name {
        builder = builder.with_account_name(name);
    }
    if let Some(issuer) = issuer {
        builder = builder.with_issuer(Some(issuer));
    }
    builder
        .build()
        .map_err(|_| VaultAuthError::ChallengeGeneration)
}

fn sanitize_otpauth_label(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .map(|c| if c == ':' { '-' } else { c })
        .collect();
    if cleaned.is_empty() {
        fallback.to_owned()
    } else {
        cleaned.chars().take(120).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_totp_verifies_current_code_and_rejects_wrong_code() {
        let generated = generate_totp_secret("Amagi", "alice@example.test").unwrap();
        assert!(generated.otpauth_uri.starts_with("otpauth://totp/"));
        assert!(generated.otpauth_uri.contains("issuer=Amagi"));
        let totp = build_totp(
            &generated.secret_bytes,
            TOTP_DIGITS,
            TOTP_PERIOD_SECONDS,
            TOTP_ALGORITHM_NAME,
            None,
            None,
        )
        .unwrap();
        let current_code = totp.generate_current().to_string();
        let step = verify_totp_code(
            &generated.secret_bytes,
            TOTP_DIGITS,
            TOTP_PERIOD_SECONDS,
            TOTP_ALGORITHM_NAME,
            &current_code,
        )
        .unwrap();
        assert!(step.is_some());

        // Accept whitespace/hyphen separated input too.
        let formatted = format!("{} {}", &current_code[..3], &current_code[3..]);
        assert_eq!(
            verify_totp_code(
                &generated.secret_bytes,
                TOTP_DIGITS,
                TOTP_PERIOD_SECONDS,
                TOTP_ALGORITHM_NAME,
                &formatted,
            )
            .unwrap(),
            step
        );

        let wrong = if current_code == "000000" {
            "111111"
        } else {
            "000000"
        };
        assert!(
            verify_totp_code(
                &generated.secret_bytes,
                TOTP_DIGITS,
                TOTP_PERIOD_SECONDS,
                TOTP_ALGORITHM_NAME,
                wrong,
            )
            .unwrap()
            .is_none()
        );
    }

    #[test]
    fn recovery_codes_normalize_case_and_separators() {
        let codes = generate_recovery_codes(RECOVERY_CODE_COUNT);
        assert_eq!(codes.len(), 10);
        let first = &codes[0];
        assert_eq!(first.display.len(), 14);
        assert!(matches_recovery_code(
            &first.salt,
            &first.hash,
            &first.display
        ));
        let lowercase_no_dash = first.display.replace('-', " ").to_ascii_lowercase();
        assert!(matches_recovery_code(
            &first.salt,
            &first.hash,
            &lowercase_no_dash
        ));
        assert!(!matches_recovery_code(
            &first.salt,
            &first.hash,
            "0000-0000-0000"
        ));
    }
}
