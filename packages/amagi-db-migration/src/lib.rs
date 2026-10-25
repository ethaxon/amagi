pub use sea_orm_migration::MigratorTraitSelf;
pub use sea_orm_migration::prelude::*;

use gel_auth::scram::StoredKey;
use sea_orm::{ConnectOptions, DatabaseConnection, TransactionTrait};

pub mod defs;
pub mod m20261201_000001_initial_schema;
mod rls;
pub mod schema;
pub mod session;

#[derive(Default)]
pub struct Migrator {
    application_password_verifier: Option<String>,
}

impl Migrator {
    pub fn with_application_password(password: &str) -> Result<Self, DbErr> {
        if password.is_empty() {
            return Err(DbErr::Custom(
                "The application database password is empty".into(),
            ));
        }
        let verifier = StoredKey::generate(password.as_bytes(), &rand::random::<[u8; 16]>(), 4096);
        Ok(Self {
            application_password_verifier: Some(verifier.to_string()),
        })
    }

    pub async fn apply_pending(
        &self,
        db: &DatabaseConnection,
        steps: Option<u32>,
    ) -> Result<(), DbErr> {
        let txn = db.begin().await?;
        // Serialize migration history and DDL across concurrent startups.
        txn.execute(Query::select().expr(
            Func::cust("pg_advisory_xact_lock").args([Expr::val(1634558311_i32), Expr::val(1)]),
        ))
        .await?;
        self.up(&txn, steps).await?;
        txn.commit().await
    }
}

#[async_trait::async_trait]
impl MigratorTraitSelf for Migrator {
    fn migrations(&self) -> Vec<Box<dyn MigrationTrait>> {
        vec![Box::new(m20261201_000001_initial_schema::Migration {
            application_password_verifier: self.application_password_verifier.clone(),
        })]
    }
}

pub fn postgres_connect_options(url: &str, password: Option<&str>) -> ConnectOptions {
    let mut options = ConnectOptions::new(url);
    if let Some(password) = password {
        let password = password.to_owned();
        options.map_sqlx_postgres_opts(move |options| options.password(&password));
    }
    options
}
