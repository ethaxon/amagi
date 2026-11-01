use std::sync::Arc;

use amagi_auth::{
    AccountBindingResolution, AuthAuditEventType, ExternalOidcIdentity, OidcAuthService,
    OidcIdentityClaim, TotpSetupFinishRequest, TotpSetupStartRequest, TotpVerifyRequest,
    VaultAuthService,
};
use amagi_config::ApiServerConfig;
use amagi_db::{
    CurrentUserId, DatabaseService,
    entities::{audit_events, libraries, users, vault_unlock_sessions},
    set_current_user_id,
};
use amagi_securitydept::{SecurityDeptOidcGateway, VerifiedBearerPrincipalFacts};
use amagi_test_utils::postgres::start_amagi_postgres;
use chrono::{Duration, Utc};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, EntityTrait, PaginatorTrait, QueryFilter, Set, TransactionTrait,
};
use serde_json::json;
use totp_rs::{Algorithm, Builder, Secret};
use uuid::Uuid;

fn sample_config(database_url: String) -> ApiServerConfig {
    let mut config = ApiServerConfig {
        default_oidc_source: Some("primary".to_owned()),
        ..ApiServerConfig::default()
    };

    config.oidc_sources.insert(
        "primary".to_owned(),
        serde_json::from_value(json!({
            "oidc": {
                "issuer_url": "https://issuer.primary",
                "well_known_url": "https://issuer.primary/.well-known/openid-configuration",
                "client_id": "interactive-client",
                "client_secret": "backend-secret"
            },
            "access_token_substrate": {
                "audiences": ["api://amagi"]
            }
        }))
        .expect("oidc source config parses"),
    );

    config.database = serde_json::from_value(json!({
        "url": database_url,
        "auto_migrate": true,
    }))
    .expect("database config parses");

    config
}

#[tokio::test]
async fn binding_an_existing_oidc_identity_reuses_the_principal_and_redacts_audit_data() {
    let postgres = start_amagi_postgres().await;
    let config = sample_config(postgres.database_url().to_owned());
    let database = DatabaseService::initialize(&config.database).await;
    assert!(
        database.startup_issue().is_none(),
        "database startup should be clean"
    );
    let service = OidcAuthService::new(
        Arc::new(config.clone()),
        SecurityDeptOidcGateway::from_api_config(&config),
        database.clone(),
    );
    let external_id = format!("subject-{}", Uuid::now_v7());
    let claims_snapshot = json!({
        "sub": external_id,
        "email": "user@example.com",
        "refresh_token": "must-not-appear",
        "client_secret": "must-not-appear"
    });

    let first = service
        .resolve_principal("primary", claims_snapshot.clone())
        .await
        .expect("principal resolves");
    assert!(matches!(first, AccountBindingResolution::Created(_)));

    let second = service
        .resolve_principal("primary", claims_snapshot.clone())
        .await
        .expect("principal reuses binding");
    assert!(matches!(second, AccountBindingResolution::Reused(_)));
    assert_eq!(first.principal().user_id(), second.principal().user_id());
    assert_eq!(
        first.principal().auth_user_id(),
        second.principal().auth_user_id()
    );

    let lookup_identity =
        ExternalOidcIdentity::new("primary", OidcIdentityClaim::Sub, claims_snapshot)
            .expect("lookup identity builds");
    let lookup = service
        .binding_repository()
        .lookup_by_external_identity(&lookup_identity)
        .await
        .expect("binding lookup succeeds")
        .expect("binding exists");
    assert_eq!(lookup.user_id(), first.principal().user_id());
    assert_eq!(lookup.auth_user_id(), first.principal().auth_user_id());
    assert_eq!(
        lookup.oidc_subject(),
        first.principal().external_identity().oidc_subject()
    );

    let subject_lookup = service
        .binding_repository()
        .lookup_by_oidc_subject(
            first.principal().external_identity().source_key(),
            first.principal().external_identity().oidc_subject(),
        )
        .await
        .expect("subject lookup succeeds")
        .expect("subject binding exists");
    assert_eq!(subject_lookup.user_id(), first.principal().user_id());

    let bearer_resolution = service
        .resolve_bearer_principal_from_facts(VerifiedBearerPrincipalFacts {
            source_key: "primary".to_owned(),
            subject: Some(external_id.clone()),
            issuer: Some("https://issuer.primary".to_owned()),
            audiences: vec!["api://amagi".to_owned()],
            scopes: vec!["bookmarks:read".to_owned()],
            authorized_party: Some("extension-web".to_owned()),
            claims: serde_json::Map::from_iter([(
                "email".to_owned(),
                json!("different@example.com"),
            )]),
        })
        .await
        .expect("bearer subject lookup succeeds");
    let bearer_principal = bearer_resolution
        .principal
        .expect("bearer subject should resolve existing binding");
    assert_eq!(
        bearer_principal.user_id,
        first.principal().user_id().to_string()
    );
    assert_eq!(
        bearer_principal.auth_user_id,
        first.principal().auth_user_id().to_string()
    );
    assert_eq!(bearer_principal.oidc_subject, external_id);

    let connection = database
        .connection()
        .expect("database connection is present");
    let txn = connection
        .begin()
        .await
        .expect("audit query transaction starts");
    set_current_user_id(&txn, CurrentUserId::new(first.principal().user_id()))
        .await
        .expect("user context is set");

    let event_count = audit_events::Entity::find()
        .filter(audit_events::Column::UserId.eq(first.principal().user_id()))
        .count(&txn)
        .await
        .expect("audit count query succeeds");
    assert_eq!(event_count, 4);

    let payload = audit_events::Entity::find()
        .filter(audit_events::Column::UserId.eq(first.principal().user_id()))
        .filter(
            audit_events::Column::EventType
                .eq(AuthAuditEventType::OidcAccountBindingCreated.as_str()),
        )
        .one(&txn)
        .await
        .expect("audit payload query succeeds")
        .expect("audit payload row exists")
        .payload_json;
    let payload_text = payload.to_string();
    assert!(!payload_text.contains("refresh_token"));
    assert!(!payload_text.contains("client_secret"));

    let principal_resolved = audit_events::Entity::find()
        .filter(audit_events::Column::UserId.eq(first.principal().user_id()))
        .filter(audit_events::Column::EventType.eq(AuthAuditEventType::PrincipalResolved.as_str()))
        .one(&txn)
        .await
        .expect("principal resolved audit query succeeds");
    assert!(
        principal_resolved.is_some(),
        "principal resolved audit row should exist"
    );

    txn.rollback()
        .await
        .expect("audit query transaction rolls back");
}

#[tokio::test]
async fn oidc_subject_cache_updates_and_invalidates_when_binding_subject_rotates() {
    let postgres = start_amagi_postgres().await;
    let mut config = sample_config(postgres.database_url().to_owned());
    config.oidc_sources.insert(
        "email_bound".to_owned(),
        serde_json::from_value(json!({
            "oidc": {
                "issuer_url": "https://issuer.email",
                "well_known_url": "https://issuer.email/.well-known/openid-configuration",
                "client_id": "interactive-client",
                "client_secret": "backend-secret"
            },
            "oidc_identity_claim": { "type": "email" },
            "access_token_substrate": {
                "audiences": ["api://amagi"]
            }
        }))
        .expect("email_bound oidc source parses"),
    );

    let database = DatabaseService::initialize(&config.database).await;
    assert!(database.startup_issue().is_none());
    let service = OidcAuthService::new(
        Arc::new(config.clone()),
        SecurityDeptOidcGateway::from_api_config(&config),
        database,
    );

    let initial_subject = format!("sub-old-{}", Uuid::now_v7());
    let rotated_subject = format!("sub-new-{}", Uuid::now_v7());

    // Unbound subject returns None and is not negatively cached.
    assert!(
        service
            .binding_repository()
            .lookup_by_oidc_subject("email_bound", &initial_subject)
            .await
            .expect("cold lookup succeeds")
            .is_none()
    );

    // Creating a binding immediately makes the subject resolvable.
    let created = service
        .resolve_principal(
            "email_bound",
            json!({
                "sub": initial_subject,
                "email": "rotate@example.com"
            }),
        )
        .await
        .expect("initial binding created");
    assert!(matches!(created, AccountBindingResolution::Created(_)));

    let initial_lookup = service
        .binding_repository()
        .lookup_by_oidc_subject("email_bound", &initial_subject)
        .await
        .expect("initial subject lookup succeeds")
        .expect("initial subject is cached and resolvable");
    assert_eq!(initial_lookup.user_id(), created.principal().user_id());

    // Re-authenticating with the same email identity claim and a rotated sub invalidates the old
    // subject cache entry and populates the new subject.
    let rotated = service
        .resolve_principal(
            "email_bound",
            json!({
                "sub": rotated_subject,
                "email": "rotate@example.com"
            }),
        )
        .await
        .expect("binding reused on rotated sub");
    assert!(matches!(rotated, AccountBindingResolution::Reused(_)));
    assert_eq!(rotated.principal().user_id(), created.principal().user_id());

    assert!(
        service
            .binding_repository()
            .lookup_by_oidc_subject("email_bound", &initial_subject)
            .await
            .expect("old subject lookup succeeds")
            .is_none(),
        "stale subject must be invalidated after subject rotation"
    );

    let rotated_lookup = service
        .binding_repository()
        .lookup_by_oidc_subject("email_bound", &rotated_subject)
        .await
        .expect("new subject lookup succeeds")
        .expect("rotated subject resolves to existing user");
    assert_eq!(rotated_lookup.user_id(), created.principal().user_id());
    assert_eq!(rotated_lookup.oidc_subject(), rotated_subject);
}

#[tokio::test]
async fn expired_vault_unlock_sessions_are_cleaned_up_and_recovery_codes_batch_insert() {
    let postgres = start_amagi_postgres().await;
    let config = sample_config(postgres.database_url().to_owned());
    let database = DatabaseService::initialize(&config.database).await;
    let vault = VaultAuthService::new(database.clone(), &config).unwrap();

    let owner = Uuid::now_v7();
    let other_owner = Uuid::now_v7();
    let owner_vault_id = Uuid::now_v7();
    let other_vault_id = Uuid::now_v7();
    let owner_expired_session = Uuid::now_v7();
    let owner_active_session = Uuid::now_v7();
    let other_expired_session = Uuid::now_v7();
    let now = Utc::now().fixed_offset();

    for (user_id, library_id, sessions) in [
        (
            owner,
            owner_vault_id,
            vec![
                (owner_expired_session, now - Duration::minutes(5)),
                (owner_active_session, now + Duration::minutes(10)),
            ],
        ),
        (
            other_owner,
            other_vault_id,
            vec![(other_expired_session, now - Duration::minutes(5))],
        ),
    ] {
        let txn = database.connection().unwrap().begin().await.unwrap();
        set_current_user_id(&txn, CurrentUserId::new(user_id))
            .await
            .unwrap();
        users::ActiveModel {
            id: Set(user_id),
            status: Set("active".to_owned()),
            ..Default::default()
        }
        .insert(&txn)
        .await
        .unwrap();
        libraries::ActiveModel {
            id: Set(library_id),
            owner_user_id: Set(user_id),
            kind: Set("vault".to_owned()),
            name: Set("Vault".to_owned()),
            ..Default::default()
        }
        .insert(&txn)
        .await
        .unwrap();
        for (session_id, expires_at) in sessions {
            vault_unlock_sessions::ActiveModel {
                id: Set(session_id),
                user_id: Set(user_id),
                library_id: Set(library_id),
                auth_context_json: Set(json!({ "authMethod": "totp" })),
                acr: Set(Some("aal2".to_owned())),
                amr: Set(vec!["otp".to_owned()]),
                expires_at: Set(expires_at),
                created_at: Set(now - Duration::minutes(20)),
                ..Default::default()
            }
            .insert(&txn)
            .await
            .unwrap();
        }
        txn.commit().await.unwrap();
    }

    let setup = vault
        .start_totp_setup(
            owner,
            TotpSetupStartRequest {
                step_up_token: None,
            },
        )
        .await
        .unwrap();
    let secret = Secret::try_from_base32(&setup.secret).unwrap();
    let totp = Builder::new()
        .with_algorithm(Algorithm::SHA1)
        .with_digits(setup.digits)
        .with_skew(1)
        .with_step_duration(u64::from(setup.period_seconds))
        .with_secret(secret)
        .with_issuer(Some(setup.issuer))
        .with_account_name(setup.account_name)
        .build()
        .unwrap();
    let code = totp.generate_current().to_string();
    let finished = vault
        .finish_totp_setup(
            owner,
            TotpSetupFinishRequest {
                setup_id: setup.setup_id,
                code,
            },
        )
        .await
        .unwrap();
    assert_eq!(finished.recovery_codes.len(), 10);

    let unlocked = vault
        .unlock_with_totp(
            owner,
            owner_vault_id,
            Uuid::new_v4(),
            TotpVerifyRequest {
                code: None,
                recovery_code: Some(finished.recovery_codes[0].clone()),
            },
        )
        .await
        .unwrap();

    let owner_txn = database.connection().unwrap().begin().await.unwrap();
    set_current_user_id(&owner_txn, CurrentUserId::new(owner))
        .await
        .unwrap();
    let owner_sessions: Vec<Uuid> = vault_unlock_sessions::Entity::find()
        .all(&owner_txn)
        .await
        .unwrap()
        .into_iter()
        .map(|row| row.id)
        .collect();
    owner_txn.rollback().await.unwrap();
    assert!(!owner_sessions.contains(&owner_expired_session));
    assert!(owner_sessions.contains(&owner_active_session));
    assert!(owner_sessions.contains(&unlocked.unlock_session_id));

    let other_txn = database.connection().unwrap().begin().await.unwrap();
    set_current_user_id(&other_txn, CurrentUserId::new(other_owner))
        .await
        .unwrap();
    let other_present = vault_unlock_sessions::Entity::find_by_id(other_expired_session)
        .one(&other_txn)
        .await
        .unwrap()
        .is_some();
    other_txn.rollback().await.unwrap();
    assert!(other_present);
}
