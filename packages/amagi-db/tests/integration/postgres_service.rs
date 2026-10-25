use amagi_config::DatabaseConfig;
use amagi_db::entities::users;
use amagi_db::{
    AuthLookupIdentity, CurrentUserId, DatabaseService, DatabaseState,
    current_auth_lookup_identity, current_user_id, set_auth_lookup_identity, set_current_user_id,
};
use amagi_test_utils::postgres::{start_amagi_postgres, start_postgres};
use sea_orm::{
    ConnectionTrait, Database, DbBackend, Statement, TransactionTrait, sea_query::Query,
};
use serde_json::json;
use uuid::Uuid;

#[tokio::test]
async fn auto_migrated_connections_set_and_read_transaction_rls_identity() {
    let postgres = start_amagi_postgres().await;

    let config: DatabaseConfig = serde_json::from_value(json!({
        "url": postgres.database_url(),
        "auto_migrate": true,
    }))
    .expect("test database config deserializes");
    let service = DatabaseService::initialize(&config).await;

    let readiness = service.readiness_report().await;
    assert_eq!(readiness.state, DatabaseState::Ready, "{readiness:?}");

    let connection = service
        .connection()
        .expect("database connection is available");
    let txn = connection.begin().await.expect("transaction starts");
    let user_id = CurrentUserId::new(Uuid::now_v7());

    set_current_user_id(&txn, user_id)
        .await
        .expect("RLS helper stores current user ID");
    let auth_lookup_identity =
        AuthLookupIdentity::for_oidc_identity_key("primary", "oidc-sub-123", "oidc-user-123");
    set_auth_lookup_identity(&txn, &auth_lookup_identity)
        .await
        .expect("auth lookup helper stores lookup identity");

    assert_eq!(
        current_user_id(&txn).await.expect("user id reads back"),
        Some(user_id.into_uuid())
    );
    assert_eq!(
        current_auth_lookup_identity(&txn)
            .await
            .expect("auth lookup identity reads back"),
        Some(auth_lookup_identity)
    );

    txn.rollback().await.expect("transaction rolls back");
}

#[tokio::test]
async fn automatic_initial_migration_provisions_the_restricted_application_login() {
    let postgres = start_postgres("amagi", "postgres", "postgres").await;
    let admin = Database::connect(postgres.database_url()).await.unwrap();
    let mut config: DatabaseConfig = serde_json::from_value(json!({
        "url": postgres.database_url().replacen("postgres:postgres@", "amagi@", 1),
        "password": "application'password%",
        "migration_url": postgres.database_url().replacen(":postgres@", "@", 1),
        "migration_password": "postgres",
    }))
    .unwrap();
    let sql = |text| Statement::from_string(DbBackend::Postgres, text);

    let service = DatabaseService::initialize(&config).await;
    assert_eq!(
        service.readiness_report().await.state,
        DatabaseState::ConnectionFailed
    );
    let empty = admin
        .query_one_raw(sql(
            "SELECT to_regclass('public.seaql_migrations') IS NULL
                AND NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'amagi') AS empty",
        ))
        .await
        .unwrap()
        .unwrap();
    assert!(empty.try_get_by::<bool, _>("empty").unwrap());

    config.auto_migrate = true.into();
    let (first, second) = tokio::join!(
        DatabaseService::initialize(&config),
        DatabaseService::initialize(&config)
    );
    assert_eq!(second.readiness_report().await.state, DatabaseState::Ready);
    let readiness = first.readiness_report().await;
    assert_eq!(readiness.state, DatabaseState::Ready, "{readiness:?}");
    let application_connection = first.connection().unwrap();
    let role = application_connection
        .query_one_raw(sql("SELECT current_user AS role, session_user AS login"))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        role.try_get_by::<String, _>("role").unwrap(),
        "amagi_scoped_access"
    );
    assert_eq!(role.try_get_by::<String, _>("login").unwrap(), "amagi");
    assert!(
        application_connection
            .query_all(
                Query::select()
                    .column(users::Column::Id)
                    .from(users::Entity)
            )
            .await
            .is_ok()
    );
    assert!(
        application_connection
            .query_all(Query::select().column("version").from("seaql_migrations"))
            .await
            .is_err()
    );
}
