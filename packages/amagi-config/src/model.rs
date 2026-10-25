use std::{borrow::Cow, collections::BTreeMap, fmt, net::SocketAddr};

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
pub use securitydept_core::oidc::SecretString;
use securitydept_core::{
    oidc::MokaPendingOauthStoreConfig,
    token_set_context::{
        access_token_substrate::AccessTokenSubstrateConfig,
        backend_oidc_mode::MokaPendingAuthStateMetadataRedemptionConfig,
        cross_mode_config::{
            BackendOidcModeOverrideConfig, FrontendOidcModeOverrideConfig,
            TokenSetOidcSharedIntersectionConfig,
        },
    },
};
use serde::{Deserialize, Deserializer, Serialize, de};

use crate::error::{ConfigError, ConfigResult};

pub const DEFAULT_OIDC_SOURCE_KEY: &str = "default";

pub type OidcSharedSourceConfig = TokenSetOidcSharedIntersectionConfig;
pub type BackendOidcSourceConfig = BackendOidcModeOverrideConfig<
    MokaPendingOauthStoreConfig,
    MokaPendingAuthStateMetadataRedemptionConfig,
>;
pub type FrontendOidcSourceConfig = FrontendOidcModeOverrideConfig;
pub type AccessTokenSubstrateSourceConfig = AccessTokenSubstrateConfig;

#[derive(Debug, Clone)]
pub struct ApiServerConfig {
    pub server: ServerConfig,
    pub external_base_url: String,
    pub default_oidc_source: Option<String>,
    pub oidc_sources: BTreeMap<String, OidcSourceConfig>,
    pub token_set: TokenSetConfig,
    pub database: DatabaseConfig,
    pub clients: BTreeMap<String, crate::ClientManifestConfig>,
    pub cors: CorsConfig,
    pub vault: VaultConfig,
    pub resource_grants: ResourceGrantsConfig,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ServerConfig {
    pub host: String,
    pub port: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct DatabaseConfig {
    pub url: Option<SecretString>,
    pub password: Option<SecretString>,
    pub auto_migrate: BooleanLike,
    pub migration_url: Option<SecretString>,
    pub migration_password: Option<SecretString>,
    #[schemars(range(min = 1, max = 1000))]
    pub max_connections: u32,
    #[schemars(range(min = 0, max = 1000))]
    pub min_connections: u32,
    #[schemars(range(min = 1, max = 300))]
    pub acquire_timeout_seconds: u64,
    #[schemars(range(min = 1, max = 86400))]
    pub idle_timeout_seconds: u64,
    #[schemars(range(min = 1, max = 86400))]
    pub max_lifetime_seconds: u64,
}

impl Default for DatabaseConfig {
    fn default() -> Self {
        Self {
            url: None,
            password: None,
            auto_migrate: BooleanLike::default(),
            migration_url: None,
            migration_password: None,
            max_connections: 20,
            min_connections: 2,
            acquire_timeout_seconds: 10,
            idle_timeout_seconds: 300,
            max_lifetime_seconds: 1800,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct TokenSetConfig {
    pub storage_policy: TokenSetStoragePolicyConfig,
    pub browser_client_binding_required: bool,
    pub cookie_session_dashboard_only: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct TokenSetStoragePolicyConfig {
    pub pending_state_store: String,
    pub refresh_token_material: String,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct OidcSourceConfig {
    pub oidc: OidcSharedSourceConfig,
    pub backend_oidc: BackendOidcSourceConfig,
    pub frontend_oidc: FrontendOidcSourceConfig,
    pub access_token_substrate: AccessTokenSubstrateSourceConfig,
    pub oidc_identity_claim: OidcIdentityClaimConfig,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum OidcIdentityClaimConfig {
    #[default]
    Sub,
    Email,
    Name,
    PreferredUsername,
    CustomClaim {
        claim_name: String,
    },
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct BooleanLike(pub(crate) bool);

impl BooleanLike {
    pub(crate) fn from_str(value: &str) -> Option<bool> {
        match value.trim().to_ascii_lowercase().as_str() {
            "1" | "true" | "yes" | "on" => Some(true),
            "0" | "false" | "no" | "off" => Some(false),
            _ => None,
        }
    }
}

impl fmt::Debug for BooleanLike {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(&self.0, formatter)
    }
}

impl From<BooleanLike> for bool {
    fn from(value: BooleanLike) -> Self {
        value.0
    }
}

impl From<bool> for BooleanLike {
    fn from(value: bool) -> Self {
        Self(value)
    }
}

impl JsonSchema for BooleanLike {
    fn inline_schema() -> bool {
        true
    }

    fn schema_name() -> Cow<'static, str> {
        "BooleanLike".into()
    }

    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "oneOf": [
                { "type": "boolean" },
                { "type": "integer", "enum": [0, 1] },
                {
                    "type": "string",
                    "enum": ["true", "false", "yes", "no", "on", "off", "1", "0"]
                }
            ]
        })
    }
}

impl<'de> Deserialize<'de> for BooleanLike {
    fn deserialize<D>(deserializer: D) -> std::result::Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Repr {
            Bool(bool),
            Signed(i64),
            Unsigned(u64),
            String(String),
        }

        let repr = Repr::deserialize(deserializer)?;
        let value = match repr {
            Repr::Bool(value) => value,
            Repr::Signed(value) => match value {
                0 => false,
                1 => true,
                _ => {
                    return Err(de::Error::custom(format!(
                        "invalid boolean-like integer `{value}`"
                    )));
                }
            },
            Repr::Unsigned(value) => match value {
                0 => false,
                1 => true,
                _ => {
                    return Err(de::Error::custom(format!(
                        "invalid boolean-like integer `{value}`"
                    )));
                }
            },
            Repr::String(value) => BooleanLike::from_str(&value).ok_or_else(|| {
                de::Error::custom(format!("invalid boolean-like value `{value}`"))
            })?,
        };

        Ok(Self(value))
    }
}

impl ApiServerConfig {
    pub fn bind_addr(&self) -> ConfigResult<SocketAddr> {
        format!("{}:{}", self.server.host, self.server.port)
            .parse::<SocketAddr>()
            .map_err(|source| ConfigError::Invalid {
                message: format!(
                    "invalid API bind address `{}:{}`: {source}",
                    self.server.host, self.server.port
                ),
            })
    }
}

impl Default for ApiServerConfig {
    fn default() -> Self {
        let server = ServerConfig::default();

        Self {
            server: server.clone(),
            external_base_url: default_external_base_url(&server),
            default_oidc_source: None,
            oidc_sources: BTreeMap::new(),
            token_set: TokenSetConfig::default(),
            database: DatabaseConfig::default(),
            clients: BTreeMap::new(),
            cors: CorsConfig::default(),
            vault: VaultConfig::default(),
            resource_grants: ResourceGrantsConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ResourceGrantsConfig {
    pub signing_key: Option<SecretString>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct CorsConfig {
    pub allow_clients: Vec<String>,
    pub additional_origins: Vec<crate::NamedCorsOriginRule>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct VaultConfig {
    #[schemars(range(min = 60, max = 3600))]
    pub unlock_ttl_seconds: u64,
    pub webauthn: VaultWebAuthnConfig,
}
impl Default for VaultConfig {
    fn default() -> Self {
        Self {
            unlock_ttl_seconds: 900,
            webauthn: Default::default(),
        }
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct VaultWebAuthnConfig {
    pub rp_id: String,
    pub rp_origin: String,
    pub rp_name: String,
    pub allow_clients: Vec<String>,
    pub additional_origins: Vec<crate::NamedWebAuthnOriginRule>,
}
impl Default for VaultWebAuthnConfig {
    fn default() -> Self {
        Self {
            rp_id: "localhost".into(),
            rp_origin: "http://localhost:4174".into(),
            rp_name: "Amagi".into(),
            allow_clients: vec![],
            additional_origins: vec![],
        }
    }
}
impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            host: "127.0.0.1".to_owned(),
            port: 7800,
        }
    }
}

impl Default for TokenSetConfig {
    fn default() -> Self {
        Self {
            storage_policy: TokenSetStoragePolicyConfig::default(),
            browser_client_binding_required: true,
            cookie_session_dashboard_only: true,
        }
    }
}

impl Default for TokenSetStoragePolicyConfig {
    fn default() -> Self {
        Self {
            pending_state_store: "server-moka".to_owned(),
            refresh_token_material: "sealed".to_owned(),
        }
    }
}

impl Default for OidcSourceConfig {
    fn default() -> Self {
        Self {
            oidc: OidcSharedSourceConfig {
                pkce_enabled: true,
                ..OidcSharedSourceConfig::default()
            },
            backend_oidc: BackendOidcSourceConfig::default(),
            frontend_oidc: FrontendOidcSourceConfig::default(),
            access_token_substrate: AccessTokenSubstrateSourceConfig::default(),
            oidc_identity_claim: OidcIdentityClaimConfig::default(),
        }
    }
}

pub(crate) fn default_external_base_url(server: &ServerConfig) -> String {
    format!("http://{}:{}", server.host, server.port)
}
