mod error;
mod loader;
mod manifest;
mod model;
pub use manifest::*;
pub use model::VaultWebAuthnConfig;
mod schema;
mod validation;

pub use error::{ConfigError, ConfigResult};
pub use loader::ConfigLoadOptions;
pub use model::{
    AccessTokenSubstrateSourceConfig, ApiServerConfig, BackendOidcSourceConfig, BooleanLike,
    CorsConfig, DEFAULT_OIDC_SOURCE_KEY, DatabaseConfig, FrontendOidcSourceConfig,
    OidcIdentityClaimConfig, OidcSharedSourceConfig, OidcSourceConfig, ResourceGrantsConfig,
    SecretString, ServerConfig, TokenSetConfig, TokenSetStoragePolicyConfig, VaultConfig,
};
pub use validation::parse_webauthn_origin;

#[cfg(test)]
mod tests {
    use std::{
        collections::BTreeMap,
        fs,
        path::PathBuf,
        sync::{Mutex, OnceLock},
    };

    use figment::{
        Figment,
        providers::{Env, Format, Serialized, Toml},
    };

    use super::*;

    fn workspace_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
    }

    fn env_lock() -> &'static Mutex<()> {
        static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
        LOCK.get_or_init(|| Mutex::new(()))
    }

    fn with_env_vars(pairs: &[(&str, &str)], test: impl FnOnce()) {
        let _guard = env_lock().lock().expect("env lock is not poisoned");

        let previous_values = pairs
            .iter()
            .map(|(key, _)| ((*key).to_owned(), std::env::var(key).ok()))
            .collect::<Vec<_>>();

        for (key, value) in pairs {
            unsafe { std::env::set_var(key, value) };
        }

        test();

        for (key, previous_value) in previous_values {
            match previous_value {
                Some(value) => unsafe { std::env::set_var(&key, value) },
                None => unsafe { std::env::remove_var(&key) },
            }
        }
    }

    #[test]
    fn explicit_config_file_path_overrides_env_selected_file() {
        let temp_dir =
            std::env::temp_dir().join(format!("amagi-config-loader-{}", std::process::id()));
        fs::create_dir_all(&temp_dir).expect("temp dir is created");

        let env_config_path = temp_dir.join("env-config.toml");
        let cli_config_path = temp_dir.join("cli-config.toml");
        fs::write(&env_config_path, "[server]\nport = 7810\n").expect("env config file is written");
        fs::write(&cli_config_path, "[server]\nport = 7820\n").expect("cli config file is written");

        with_env_vars(
            &[(
                "AMAGI_CONFIG_FILE",
                env_config_path
                    .to_str()
                    .expect("env config path is valid utf-8"),
            )],
            || {
                let config = ApiServerConfig::load_with_options(ConfigLoadOptions {
                    config_file: Some(cli_config_path.clone()),
                })
                .expect("config loads with explicit path");

                assert_eq!(config.server.port, 7820);
            },
        );

        fs::remove_file(env_config_path).expect("env config file is removed");
        fs::remove_file(cli_config_path).expect("cli config file is removed");
        fs::remove_dir(temp_dir).expect("temp dir is removed");
    }

    #[test]
    fn oidc_client_secret_is_redacted_in_debug_output() {
        let mut oidc_sources = BTreeMap::new();
        oidc_sources.insert(
            DEFAULT_OIDC_SOURCE_KEY.to_owned(),
            OidcSourceConfig {
                oidc: OidcSharedSourceConfig {
                    client_id: Some("amagi".to_owned()),
                    client_secret: Some(SecretString::new("super-secret-value")),
                    ..OidcSharedSourceConfig::default()
                },
                ..OidcSourceConfig::default()
            },
        );

        let config = ApiServerConfig {
            default_oidc_source: Some(DEFAULT_OIDC_SOURCE_KEY.to_owned()),
            oidc_sources,
            ..ApiServerConfig::default()
        };

        let debug_output = format!("{config:?}");
        let oidc = &config.oidc_sources[DEFAULT_OIDC_SOURCE_KEY].oidc;

        assert!(!debug_output.contains("super-secret-value"));
        assert!(debug_output.contains("[REDACTED]"));
        assert_eq!(
            oidc.client_secret
                .as_ref()
                .expect("secret is configured")
                .expose_secret(),
            "super-secret-value"
        );
    }

    #[test]
    fn database_url_is_redacted_in_debug_output() {
        let config = ApiServerConfig {
            database: DatabaseConfig {
                url: Some(SecretString::new(
                    "postgres://amagi:super-secret-password@localhost:5432/amagi",
                )),
                password: Some(SecretString::new("secret-application-password")),
                migration_url: Some(SecretString::new(
                    "postgres://postgres:secret-admin-url-password@localhost:5432/amagi",
                )),
                migration_password: Some(SecretString::new("secret-admin-password")),
                ..DatabaseConfig::default()
            },
            ..ApiServerConfig::default()
        };

        let debug_output = format!("{config:?}");

        assert!(!debug_output.contains("super-secret-password"));
        assert!(!debug_output.contains("secret-application-password"));
        assert!(!debug_output.contains("secret-admin-url-password"));
        assert!(!debug_output.contains("secret-admin-password"));
        assert!(!debug_output.contains("postgres://amagi:"));
        assert!(debug_output.contains("[REDACTED]"));
        assert_eq!(
            config
                .database
                .url
                .as_ref()
                .expect("database URL is configured")
                .expose_secret(),
            "postgres://amagi:super-secret-password@localhost:5432/amagi"
        );
    }

    #[test]
    fn derived_external_base_url_follows_server_bind() {
        let figment = Figment::new().merge(Serialized::defaults(serde_json::json!({
            "server": {
                "host": "0.0.0.0",
                "port": 8900
            }
        })));

        let config = ApiServerConfig::from_figment(figment).expect("figment config loads");

        assert_eq!(config.server.host, "0.0.0.0");
        assert_eq!(config.server.port, 8900);
        assert_eq!(config.external_base_url, "http://0.0.0.0:8900");
    }

    #[test]
    fn invalid_boolean_like_reports_config_error() {
        let figment = Figment::new().merge(Serialized::defaults(serde_json::json!({
            "database": { "auto_migrate": "sometimes" }
        })));

        let error = ApiServerConfig::from_figment(figment).expect_err("invalid bool-like fails");

        assert!(matches!(error, ConfigError::Invalid { .. }));
        assert!(
            error
                .to_string()
                .contains("invalid boolean-like value `sometimes`")
        );
    }

    #[test]
    fn default_oidc_source_must_exist() {
        let figment = Figment::new().merge(Serialized::defaults(serde_json::json!({
            "default_oidc_source": "missing"
        })));

        let error = ApiServerConfig::from_figment(figment).expect_err("missing source fails");

        assert!(
            error
                .to_string()
                .contains("default_oidc_source `missing` does not exist")
        );
    }

    #[test]
    fn fixed_callback_paths_are_not_configurable() {
        let config_path =
            std::env::temp_dir().join(format!("amagi-fixed-path-test-{}.toml", std::process::id()));
        fs::write(
            &config_path,
            r#"
    [oidc_sources.primary.oidc]
    redirect_url = "/custom/callback"
"#,
        )
        .expect("temp config can be written");
        let figment = Figment::new().merge(Toml::file(&config_path));

        let error = ApiServerConfig::from_figment(figment)
            .expect_err("explicit fixed callback path is rejected");
        let _ = fs::remove_file(&config_path);

        let message = error.to_string();
        assert!(message.contains("redirect_url"), "{message}");
    }

    #[test]
    fn token_propagation_enablement_is_rejected() {
        let figment = Figment::new().merge(Serialized::defaults(serde_json::json!({
            "oidc_sources": {
                "primary": {
                    "access_token_substrate": {
                        "token_propagation": {
                            "kind": "enabled"
                        }
                    }
                }
            }
        })));

        let error =
            ApiServerConfig::from_figment(figment).expect_err("token propagation enabling fails");

        assert!(error.to_string().contains("token_propagation is disabled"));
    }

    #[test]
    fn unsafe_frontend_client_secret_is_rejected() {
        let figment = Figment::new().merge(Serialized::defaults(serde_json::json!({
            "oidc_sources": {
                "primary": {
                    "frontend_oidc": {
                        "unsafe_frontend_client_secret": "enabled"
                    }
                }
            }
        })));

        let error = ApiServerConfig::from_figment(figment)
            .expect_err("unsafe frontend client secret enabling fails");

        assert!(
            error
                .to_string()
                .contains("unsafe_frontend_client_secret is disabled")
        );
    }

    #[test]
    fn custom_claim_identity_claim_parses_from_figment() {
        let figment = Figment::new().merge(Serialized::defaults(serde_json::json!({
            "default_oidc_source": "primary",
            "oidc_sources": {
                "primary": {
                    "oidc_identity_claim": {
                        "type": "custom_claim",
                        "claim_name": "employee_id"
                    }
                }
            }
        })));

        let config = ApiServerConfig::from_figment(figment).expect("config parses");

        assert_eq!(
            config.oidc_sources["primary"].oidc_identity_claim,
            OidcIdentityClaimConfig::CustomClaim {
                claim_name: "employee_id".to_owned()
            }
        );
    }

    #[test]
    fn nested_env_keys_are_loaded_from_formal_overlay() {
        with_env_vars(
            &[
                ("AMAGI_SERVER__HOST", "0.0.0.0"),
                ("AMAGI_SERVER__PORT", "8901"),
                (
                    "AMAGI_DATABASE__URL",
                    "postgres://amagi:amagi@localhost:5432/amagi",
                ),
                ("AMAGI_DATABASE__AUTO_MIGRATE", "yes"),
                ("AMAGI_DEFAULT_OIDC_SOURCE", "default"),
                (
                    "AMAGI_OIDC_SOURCES__default__OIDC__ISSUER_URL",
                    "https://issuer.example",
                ),
                ("AMAGI_OIDC_SOURCES__default__OIDC__CLIENT_ID", "amagi"),
                (
                    "AMAGI_OIDC_SOURCES__default__OIDC__CLIENT_SECRET",
                    "top-secret",
                ),
            ],
            || {
                let figment = Figment::new().merge(Env::prefixed("AMAGI_").split("__"));
                let config = ApiServerConfig::from_figment(figment)
                    .expect("formal nested env overlay parses");

                assert_eq!(config.server.host, "0.0.0.0");
                assert_eq!(config.server.port, 8901);
                assert_eq!(config.default_oidc_source.as_deref(), Some("default"));
                assert_eq!(
                    config.oidc_sources[DEFAULT_OIDC_SOURCE_KEY]
                        .oidc
                        .remote
                        .issuer_url
                        .as_deref(),
                    Some("https://issuer.example")
                );
                assert_eq!(
                    config.oidc_sources[DEFAULT_OIDC_SOURCE_KEY]
                        .oidc
                        .client_id
                        .as_deref(),
                    Some("amagi")
                );
                assert_eq!(
                    config
                        .database
                        .url
                        .as_ref()
                        .expect("database url is configured")
                        .expose_secret(),
                    "postgres://amagi:amagi@localhost:5432/amagi"
                );
                assert!(bool::from(config.database.auto_migrate));
            },
        );
    }

    #[test]
    fn nested_env_overlay_merges_map_like_oidc_sources() {
        with_env_vars(
            &[
                ("AMAGI_DEFAULT_OIDC_SOURCE", "default"),
                (
                    "AMAGI_OIDC_SOURCES__default__OIDC__CLIENT_ID",
                    "default-client",
                ),
                (
                    "AMAGI_OIDC_SOURCES__default__OIDC__ISSUER_URL",
                    "https://issuer.default",
                ),
                (
                    "AMAGI_OIDC_SOURCES__workforce__OIDC__CLIENT_ID",
                    "workforce-client",
                ),
                (
                    "AMAGI_OIDC_SOURCES__workforce__OIDC__ISSUER_URL",
                    "https://issuer.workforce",
                ),
            ],
            || {
                let figment = Figment::new().merge(Env::prefixed("AMAGI_").split("__"));
                let config = ApiServerConfig::from_figment(figment)
                    .expect("formal nested env map overlay parses");

                assert_eq!(config.default_oidc_source.as_deref(), Some("default"));
                assert_eq!(config.oidc_sources.len(), 2);
                assert_eq!(
                    config.oidc_sources[DEFAULT_OIDC_SOURCE_KEY]
                        .oidc
                        .client_id
                        .as_deref(),
                    Some("default-client")
                );
                assert_eq!(
                    config.oidc_sources["workforce"]
                        .oidc
                        .remote
                        .issuer_url
                        .as_deref(),
                    Some("https://issuer.workforce")
                );
            },
        );
    }

    #[test]
    fn policies_are_independent_and_normalize_origins() {
        let config=ApiServerConfig::from_figment(Figment::new().merge(Serialized::defaults(serde_json::json!({"vault":{"webauthn":{"additional_origins":[{"name":"backup","type":"exact","value":"https://Backup.example:443"}]}}})))).unwrap();
        let auth = config.compile_webauthn_policy().unwrap();
        let cors = config.compile_cors_policy().unwrap();
        assert!(auth.allows("https://backup.example"));
        assert!(auth.allows("http://localhost:4174"));
        for origin in [
            "https://backup.example",
            "http://localhost:4174",
            "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        ] {
            assert!(!cors.allows(origin))
        }
    }
    #[test]
    fn origin_validation_rejects_non_origins_and_wildcards() {
        for origin in [
            "*",
            "https://*.example.test",
            "https://%2a.example.test",
            "file://localhost",
            "https://",
            "https://dashboard.example.test/",
            "https://dashboard.example.test/path",
            "https://dashboard.example.test?x=y",
            "https://dashboard.example.test#",
            "https://user@dashboard.example.test",
            "http://localhost:65536",
        ] {
            let figment = Figment::new().merge(Serialized::defaults(serde_json::json!({
                "cors": {"additional_origins": [{"type":"exact","value":origin}]},
            })));
            let error = ApiServerConfig::from_figment(figment).unwrap_err();
            assert!(
                error.to_string().contains("invalid origin"),
                "{origin}: {error}"
            );
        }
    }

    #[test]
    fn vault_validation_requires_a_matching_relying_party_and_bounded_ttl() {
        for (vault, field) in [
            (
                serde_json::json!({"unlock_ttl_seconds": 59}),
                "vault.unlock_ttl_seconds",
            ),
            (
                serde_json::json!({"unlock_ttl_seconds": 3601}),
                "vault.unlock_ttl_seconds",
            ),
            (
                serde_json::json!({"webauthn":{"rp_origin": "http://localhost:4174/path"}}),
                "vault.webauthn.rp_origin",
            ),
            (
                serde_json::json!({"webauthn":{"rp_id": "incorrect.example.net"}}),
                "vault.webauthn.rp_id",
            ),
            (
                serde_json::json!({"webauthn":{"rp_name": " "}}),
                "vault.webauthn.rp_name",
            ),
        ] {
            let figment =
                Figment::new().merge(Serialized::defaults(serde_json::json!({"vault": vault})));
            let error = ApiServerConfig::from_figment(figment).unwrap_err();
            assert!(error.to_string().contains(field), "{error}");
        }

        for ttl in [60, 3600] {
            let figment = Figment::new().merge(Serialized::defaults(serde_json::json!({
                "vault": {"unlock_ttl_seconds": ttl}
            })));
            assert_eq!(
                ApiServerConfig::from_figment(figment)
                    .unwrap()
                    .vault
                    .unlock_ttl_seconds,
                ttl
            );
        }
    }

    #[test]
    fn example_config_file_parses() {
        for file in [
            "examples/amagi.config.toml",
            "dev/amagi.config.local.toml",
            "dev/amagi.config.e2e.toml",
        ] {
            ApiServerConfig::from_figment(
                Figment::new().merge(Toml::file(workspace_root().join(file))),
            )
            .unwrap();
        }
    }

    #[test]
    fn committed_config_schema_matches_generated_snapshot() {
        let schema_path = workspace_root().join("amagi.config.schema.json");
        let committed_schema =
            fs::read_to_string(&schema_path).expect("committed config schema exists");
        let committed_schema_json: serde_json::Value = serde_json::from_str(&committed_schema)
            .expect("committed config schema parses as JSON");
        let generated_schema_json: serde_json::Value =
            serde_json::from_str(&ApiServerConfig::config_schema_pretty_json())
                .expect("generated config schema parses as JSON");

        assert_eq!(committed_schema_json, generated_schema_json);
    }

    #[test]
    fn resource_grants_signing_key_validates_and_redacts() {
        let valid_key = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc";
        let figment = Figment::new().merge(Serialized::defaults(serde_json::json!({
            "resource_grants": {
                "signing_key": valid_key
            }
        })));
        let config = ApiServerConfig::from_figment(figment).expect("valid signing key parses");
        let debug = format!("{config:?}");
        assert!(!debug.contains(valid_key));
        assert!(debug.contains("[REDACTED]"));

        for invalid_key in [
            "",
            "c2hvcnQ",
            "!!!!",
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        ] {
            let figment = Figment::new().merge(Serialized::defaults(serde_json::json!({
                "resource_grants": {
                    "signing_key": invalid_key
                }
            })));
            let error = ApiServerConfig::from_figment(figment).unwrap_err();
            assert!(
                error.to_string().contains("resource_grants.signing_key"),
                "{error}"
            );
        }
    }

    #[test]
    fn database_pool_settings_use_defaults_and_validate_bounds() {
        let default_config = ApiServerConfig::default();
        assert_eq!(default_config.database.max_connections, 20);
        assert_eq!(default_config.database.min_connections, 2);
        assert_eq!(default_config.database.acquire_timeout_seconds, 10);
        assert_eq!(default_config.database.idle_timeout_seconds, 300);
        assert_eq!(default_config.database.max_lifetime_seconds, 1800);

        let valid = ApiServerConfig::from_figment(Figment::new().merge(Serialized::defaults(
            serde_json::json!({
                "database": {
                    "max_connections": 40,
                    "min_connections": 4,
                    "acquire_timeout_seconds": 15,
                    "idle_timeout_seconds": 600,
                    "max_lifetime_seconds": 3600
                }
            }),
        )))
        .expect("valid database pool settings parse");
        assert_eq!(valid.database.max_connections, 40);
        assert_eq!(valid.database.min_connections, 4);
        assert_eq!(valid.database.acquire_timeout_seconds, 15);
        assert_eq!(valid.database.idle_timeout_seconds, 600);
        assert_eq!(valid.database.max_lifetime_seconds, 3600);

        for (database, field) in [
            (
                serde_json::json!({"max_connections": 0}),
                "database.max_connections",
            ),
            (
                serde_json::json!({"max_connections": 4, "min_connections": 5}),
                "database.min_connections",
            ),
            (
                serde_json::json!({"acquire_timeout_seconds": 0}),
                "database.acquire_timeout_seconds",
            ),
            (
                serde_json::json!({"idle_timeout_seconds": 0}),
                "database.idle_timeout_seconds",
            ),
            (
                serde_json::json!({"max_lifetime_seconds": 0}),
                "database.max_lifetime_seconds",
            ),
        ] {
            let figment = Figment::new().merge(Serialized::defaults(
                serde_json::json!({"database": database}),
            ));
            let error = ApiServerConfig::from_figment(figment).unwrap_err();
            assert!(error.to_string().contains(field), "{error}");
        }
    }
}
