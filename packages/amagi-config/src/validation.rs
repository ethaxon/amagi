use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use securitydept_core::token_set_context::{
    access_token_substrate::TokenPropagation, frontend_oidc_mode::UnsafeFrontendClientSecret,
};

use crate::{
    error::{ConfigError, ConfigResult},
    model::{
        ApiServerConfig, DatabaseConfig, OidcIdentityClaimConfig, ResourceGrantsConfig, VaultConfig,
    },
};

impl ApiServerConfig {
    pub(crate) fn validate(&mut self) -> ConfigResult<()> {
        self.database.validate()?;
        self.vault.normalize_and_validate()?;
        self.validate_clients()?;
        self.compile_cors_policy()?;
        self.compile_webauthn_policy()?;
        self.resource_grants.validate()?;

        if let Some(default_source) = &self.default_oidc_source
            && !self.oidc_sources.contains_key(default_source)
        {
            return Err(ConfigError::Invalid {
                message: format!(
                    "default_oidc_source `{default_source}` does not exist in oidc_sources"
                ),
            });
        }

        for (source_key, source_config) in &self.oidc_sources {
            if source_key.trim().is_empty() {
                return Err(ConfigError::Invalid {
                    message: "oidc_sources contains an empty source key".to_owned(),
                });
            }

            if source_config.oidc.redirect_url.is_some() {
                return Err(ConfigError::Invalid {
                    message: format!(
                        "oidc_sources.{source_key}.oidc.redirect_url is fixed by amagi and must \
                         not be configured"
                    ),
                });
            }

            if source_config
                .backend_oidc
                .oidc_client
                .redirect_url
                .is_some()
            {
                return Err(ConfigError::Invalid {
                    message: format!(
                        "oidc_sources.{source_key}.backend_oidc.redirect_url is fixed by amagi \
                         and must not be configured"
                    ),
                });
            }

            if source_config
                .frontend_oidc
                .oidc_client
                .redirect_url
                .is_some()
            {
                return Err(ConfigError::Invalid {
                    message: format!(
                        "oidc_sources.{source_key}.frontend_oidc.redirect_url is fixed by amagi \
                         and must not be configured"
                    ),
                });
            }

            if matches!(
                source_config.frontend_oidc.unsafe_frontend_client_secret,
                Some(UnsafeFrontendClientSecret::Enabled)
            ) {
                return Err(ConfigError::Invalid {
                    message: format!(
                        "oidc_sources.{source_key}.frontend_oidc.unsafe_frontend_client_secret is \
                         disabled by amagi"
                    ),
                });
            }

            if source_config.backend_oidc.pending_store.is_some() {
                return Err(ConfigError::Invalid {
                    message: format!(
                        "oidc_sources.{source_key}.backend_oidc.pending_store is owned by amagi \
                         token_set.storage_policy and must not be configured"
                    ),
                });
            }

            if !matches!(
                source_config.access_token_substrate.token_propagation,
                TokenPropagation::Disabled
            ) {
                return Err(ConfigError::Invalid {
                    message: format!(
                        "oidc_sources.{source_key}.access_token_substrate.token_propagation is \
                         disabled by amagi; remove forwarding flags"
                    ),
                });
            }

            if let OidcIdentityClaimConfig::CustomClaim { claim_name } =
                &source_config.oidc_identity_claim
                && claim_name.trim().is_empty()
            {
                return Err(ConfigError::Invalid {
                    message: format!(
                        "oidc_sources.{source_key}.oidc_identity_claim.claim_name must not be \
                         empty"
                    ),
                });
            }
        }

        Ok(())
    }
}

impl VaultConfig {
    pub(crate) fn normalize_and_validate(&mut self) -> ConfigResult<()> {
        let primary = parse_origin(&self.webauthn.rp_origin, "vault.webauthn.rp_origin")?;
        self.webauthn.rp_origin = primary.origin().ascii_serialization();
        self.webauthn().map(|_| ())
    }

    pub fn webauthn(&self) -> ConfigResult<webauthn_rs::Webauthn> {
        if !(60..=3600).contains(&self.unlock_ttl_seconds) {
            return Err(ConfigError::Invalid {
                message: "vault.unlock_ttl_seconds must be between 60 and 3600".to_owned(),
            });
        }
        if self.webauthn.rp_name.trim().is_empty() {
            return Err(ConfigError::Invalid {
                message: "vault.webauthn.rp_name must not be blank".to_owned(),
            });
        }
        let origin = parse_origin(&self.webauthn.rp_origin, "vault.webauthn.rp_origin")?;
        webauthn_rs::WebauthnBuilder::new(&self.webauthn.rp_id, &origin)
            .and_then(|builder| builder.rp_name(self.webauthn.rp_name.trim()).build())
            .map_err(|_| ConfigError::Invalid {
                message: "vault.webauthn.rp_id must match vault.webauthn.rp_origin or be its parent domain"
                    .to_owned(),
            })
    }
}

pub fn parse_webauthn_origin(value: &str, field: &str) -> ConfigResult<(url::Url, String)> {
    crate::manifest::parse_auth(value).ok_or_else(|| ConfigError::Invalid {
        message: format!("{field} contains an invalid WebAuthn origin"),
    })
}

fn parse_origin(value: &str, field: &str) -> ConfigResult<url::Url> {
    let invalid = || ConfigError::Invalid {
        message: format!("{field} must contain an HTTP or HTTPS origin without a path or wildcard"),
    };
    let (scheme, authority) = value.split_once("://").ok_or_else(invalid)?;
    if !(scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
        || authority.is_empty()
        || authority.contains(['/', '?', '#', '@', '*', '\\'])
        || authority
            .chars()
            .any(|character| character.is_whitespace() || character.is_control())
    {
        return Err(invalid());
    }
    let origin = url::Url::parse(value).map_err(|_| invalid())?;
    if origin.host_str().is_none_or(|host| host.contains('*')) {
        return Err(invalid());
    }
    Ok(origin)
}

impl ResourceGrantsConfig {
    pub fn validate(&self) -> ConfigResult<()> {
        if let Some(signing_key) = &self.signing_key {
            let decoded = URL_SAFE_NO_PAD
                .decode(signing_key.expose_secret())
                .ok()
                .filter(|bytes| bytes.len() == 32);
            if decoded.is_none() {
                return Err(ConfigError::Invalid {
                    message: "resource_grants.signing_key must be 32 base64url-no-padding bytes"
                        .to_owned(),
                });
            }
        }
        Ok(())
    }
}

impl DatabaseConfig {
    pub(crate) fn validate(&self) -> ConfigResult<()> {
        if !(1..=1000).contains(&self.max_connections) {
            return Err(ConfigError::Invalid {
                message: "database.max_connections must be between 1 and 1000".to_owned(),
            });
        }
        if self.min_connections > self.max_connections {
            return Err(ConfigError::Invalid {
                message: "database.min_connections must not exceed database.max_connections"
                    .to_owned(),
            });
        }
        if !(1..=300).contains(&self.acquire_timeout_seconds) {
            return Err(ConfigError::Invalid {
                message: "database.acquire_timeout_seconds must be between 1 and 300".to_owned(),
            });
        }
        if !(1..=86400).contains(&self.idle_timeout_seconds) {
            return Err(ConfigError::Invalid {
                message: "database.idle_timeout_seconds must be between 1 and 86400".to_owned(),
            });
        }
        if !(1..=86400).contains(&self.max_lifetime_seconds) {
            return Err(ConfigError::Invalid {
                message: "database.max_lifetime_seconds must be between 1 and 86400".to_owned(),
            });
        }
        Ok(())
    }
}
