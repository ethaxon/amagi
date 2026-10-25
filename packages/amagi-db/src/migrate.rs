use amagi_db_migration::Migrator;
use sea_orm::DatabaseConnection;

use crate::error::{DbError, DbResult};

pub(crate) async fn run_auto_migrate(
    connection: &DatabaseConnection,
    application_password: Option<&str>,
) -> DbResult<()> {
    let migrator = match application_password {
        Some(password) => {
            Migrator::with_application_password(password).map_err(|_| DbError::Migration)?
        }
        None => Migrator::default(),
    };
    migrator
        .apply_pending(connection, None)
        .await
        .map_err(|_| DbError::Migration)
}

pub async fn core_schema_ready(connection: &DatabaseConnection) -> DbResult<bool> {
    use crate::entities::{spokes, users, webauthn_credentials};
    use sea_orm::{
        ConnectionTrait,
        sea_query::{
            DynIden, ExprTrait, Func, IntoIden, PostgresQueryBuilder, Query, TableRefBuilder,
        },
    };

    let exists = |table: DynIden| {
        let mut name = String::new();
        PostgresQueryBuilder.prepare_table_name(&("public", table).into(), &mut name);
        Func::cust("to_regclass").arg(name).is_not_null()
    };
    let row = connection
        .query_one(
            Query::select().expr_as(
                exists(users::Entity.into_iden())
                    .and(exists(webauthn_credentials::Entity.into_iden()))
                    .and(exists(spokes::Entity.into_iden())),
                "schema_ready",
            ),
        )
        .await
        .map_err(|_| DbError::Query)?;

    Ok(row
        .as_ref()
        .and_then(|value| value.try_get::<bool>("", "schema_ready").ok())
        .unwrap_or(false))
}
