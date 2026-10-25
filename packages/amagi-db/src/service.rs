use std::{fmt, time::Duration};

use amagi_config::DatabaseConfig;
use amagi_db_migration::postgres_connect_options;
use sea_orm::{ConnectOptions, Database, DatabaseConnection};

use crate::{
    error::StartupIssueKind,
    health::{DatabaseReport, DatabaseState},
    migrate,
};

#[derive(Clone, Default)]
pub struct DatabaseService {
    configured: bool,
    auto_migrate: bool,
    connection: Option<DatabaseConnection>,
    startup_issue: Option<StartupIssueKind>,
}

impl fmt::Debug for DatabaseService {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("DatabaseService")
            .field("configured", &self.configured)
            .field("auto_migrate", &self.auto_migrate)
            .field("connection_present", &self.connection.is_some())
            .field(
                "startup_issue",
                &self.startup_issue.map(StartupIssueKind::code),
            )
            .finish()
    }
}

impl DatabaseService {
    pub async fn initialize(config: &DatabaseConfig) -> Self {
        let configured_url = config
            .url
            .as_ref()
            .map(|value| value.expose_secret().trim())
            .filter(|value| !value.is_empty());

        let Some(database_url) = configured_url else {
            return Self {
                configured: false,
                auto_migrate: bool::from(config.auto_migrate),
                connection: None,
                startup_issue: None,
            };
        };

        let auto_migrate = bool::from(config.auto_migrate);
        let connection = match Self::connect(config, database_url, auto_migrate).await {
            Ok(connection) => connection,
            Err(issue) => {
                return Self {
                    configured: true,
                    auto_migrate,
                    connection: None,
                    startup_issue: Some(issue),
                };
            }
        };

        Self {
            configured: true,
            auto_migrate,
            connection: Some(connection),
            startup_issue: None,
        }
    }

    async fn connect(
        config: &DatabaseConfig,
        database_url: &str,
        auto_migrate: bool,
    ) -> Result<DatabaseConnection, StartupIssueKind> {
        let password = config.password.as_ref().map(|value| value.expose_secret());
        let migration_url = config
            .migration_url
            .as_ref()
            .map(|value| value.expose_secret());

        if auto_migrate && let Some(migration_url) = migration_url {
            let migration_password = config
                .migration_password
                .as_ref()
                .map(|value| value.expose_secret());
            if password.is_some() && password == migration_password {
                return Err(StartupIssueKind::MigrationFailed);
            }
            let mut options = postgres_connect_options(migration_url, migration_password);
            options
                .set_schema_search_path("public")
                .sqlx_logging(false)
                .acquire_timeout(Duration::from_secs(config.acquire_timeout_seconds));
            let migrator_connection = Database::connect(options)
                .await
                .map_err(|_| StartupIssueKind::MigrationFailed)?;
            migrate::run_auto_migrate(&migrator_connection, password)
                .await
                .map_err(|_| StartupIssueKind::MigrationFailed)?;
            migrator_connection
                .close()
                .await
                .map_err(|_| StartupIssueKind::MigrationFailed)?;
        }

        let options = Self::application_connect_options(database_url, password, config);
        let connection = Database::connect(options)
            .await
            .map_err(|_| StartupIssueKind::ConnectionFailed)?;
        if auto_migrate && migration_url.is_none() {
            migrate::run_auto_migrate(&connection, None)
                .await
                .map_err(|_| StartupIssueKind::MigrationFailed)?;
        }
        Ok(connection)
    }

    fn application_connect_options(
        database_url: &str,
        password: Option<&str>,
        config: &DatabaseConfig,
    ) -> ConnectOptions {
        let mut options = postgres_connect_options(database_url, password);
        options
            .sqlx_logging(false)
            .max_connections(config.max_connections)
            .min_connections(config.min_connections.min(config.max_connections))
            .acquire_timeout(Duration::from_secs(config.acquire_timeout_seconds))
            .idle_timeout(Duration::from_secs(config.idle_timeout_seconds))
            .max_lifetime(Duration::from_secs(config.max_lifetime_seconds));
        options
    }

    pub fn is_configured(&self) -> bool {
        self.configured
    }

    pub fn auto_migrate(&self) -> bool {
        self.auto_migrate
    }

    pub fn connection(&self) -> Option<&DatabaseConnection> {
        self.connection.as_ref()
    }

    pub fn startup_issue(&self) -> Option<StartupIssueKind> {
        self.startup_issue
    }

    pub async fn readiness_report(&self) -> DatabaseReport {
        if !self.configured {
            return self.readiness_from_state(
                DatabaseState::NotConfigured,
                Some("database is not configured"),
            );
        }

        if let Some(issue) = self.startup_issue {
            return self.readiness_from_state(
                match issue {
                    StartupIssueKind::ConnectionFailed => DatabaseState::ConnectionFailed,
                    StartupIssueKind::MigrationFailed => DatabaseState::MigrationFailed,
                },
                Some(issue.message()),
            );
        }

        let Some(connection) = self.connection() else {
            return self.readiness_from_state(
                DatabaseState::ConnectionFailed,
                Some(StartupIssueKind::ConnectionFailed.message()),
            );
        };

        if connection.ping().await.is_err() {
            return self
                .readiness_from_state(DatabaseState::PingFailed, Some("database ping failed"));
        }

        match migrate::core_schema_ready(connection).await {
            Ok(true) => self.readiness_from_state(DatabaseState::Ready, None),
            Ok(false) => self.readiness_from_state(
                DatabaseState::SchemaMissing,
                Some("core migration has not been applied"),
            ),
            Err(_) => self.readiness_from_state(
                DatabaseState::PingFailed,
                Some("database schema check failed"),
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn disabled_service_reports_not_configured() {
        let service = DatabaseService::initialize(&DatabaseConfig::default()).await;
        let health = service.health_report();
        let readiness = service.readiness_report().await;

        assert_eq!(health.state, DatabaseState::NotConfigured);
        assert_eq!(readiness.state, DatabaseState::NotConfigured);
        assert!(!health.configured);
    }

    #[test]
    fn application_connect_options_disables_sqlx_logging_and_applies_pool_settings() {
        let config = DatabaseConfig {
            max_connections: 32,
            min_connections: 4,
            acquire_timeout_seconds: 12,
            idle_timeout_seconds: 240,
            max_lifetime_seconds: 900,
            ..DatabaseConfig::default()
        };
        let options = DatabaseService::application_connect_options(
            "postgres://amagi@localhost:5432/amagi",
            None,
            &config,
        );

        assert!(!options.get_sqlx_logging());
        assert_eq!(options.get_max_connections(), Some(32));
        assert_eq!(options.get_min_connections(), Some(4));
        assert_eq!(options.get_acquire_timeout(), Some(Duration::from_secs(12)));
        assert_eq!(
            options.get_idle_timeout(),
            Some(Some(Duration::from_secs(240)))
        );
        assert_eq!(
            options.get_max_lifetime(),
            Some(Some(Duration::from_secs(900)))
        );
    }
}
