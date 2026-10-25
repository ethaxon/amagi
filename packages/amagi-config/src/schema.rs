use std::collections::BTreeMap;

use schemars::{JsonSchema, schema_for};
use serde::Deserialize;

use crate::model::{
    ApiServerConfig, CorsConfig, DatabaseConfig, OidcSourceConfig, ResourceGrantsConfig,
    ServerConfig, TokenSetConfig, VaultConfig,
};

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
struct ApiServerConfigInput {
    pub server: ServerConfig,
    pub external_base_url: Option<String>,
    pub default_oidc_source: Option<String>,
    pub oidc_sources: BTreeMap<String, OidcSourceConfig>,
    pub token_set: TokenSetConfig,
    pub database: DatabaseConfig,
    pub clients: BTreeMap<String, crate::ClientManifestConfig>,
    pub cors: CorsConfig,
    pub vault: VaultConfig,
    pub resource_grants: ResourceGrantsConfig,
}

impl ApiServerConfig {
    pub fn config_schema_pretty_json() -> String {
        serde_json::to_string_pretty(&schema_for!(ApiServerConfigInput))
            .expect("config schema serializes")
    }
}
