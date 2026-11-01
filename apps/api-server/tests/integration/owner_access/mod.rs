use amagi_config::{ApiServerConfig, VaultConfig};
use amagi_db::{
    CurrentUserId,
    entities::{users, vault_unlock_sessions, webauthn_credentials},
    set_current_user_id,
};
use amagi_test_utils::postgres::{StartedPostgres, start_amagi_rls_postgres};
use axum::{
    body::{Body, to_bytes},
    http::{Request, header},
};
use chrono::{DateTime, Utc};
use sea_orm::{
    ActiveModelTrait, ConnectionTrait, EntityTrait, PaginatorTrait, Set, TransactionTrait,
};
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;
use webauthn_authenticator_rs::{WebauthnAuthenticator, prelude::Url, softpasskey::SoftPasskey};

use crate::app::AppState;
use crate::app::{BearerPrincipalOverride, build_app, build_state};
use axum::{Router, http::StatusCode};

const CREDENTIALS: &str = "/api/v1/auth/webauthn/credentials";
const REGISTER_START: &str = "/api/v1/auth/webauthn/register/start";
const REGISTER_FINISH: &str = "/api/v1/auth/webauthn/register/finish";
const STEP_UP_START: &str = "/api/v1/auth/webauthn/step-up/start";
const STEP_UP_FINISH: &str = "/api/v1/auth/webauthn/step-up/finish";
const VAULT_CONTEXT: &str = "461016c1-45a3-4b74-9cd8-04a40c5c58a7";
const VAULTS: &str = "/api/v1/vault/libraries";
const LIBRARIES: &str = "/api/v1/libraries";
const SEARCH: &str = "/api/v1/search";
const LOOKUP: &str = "/api/v1/nodes/lookup";

mod bookmark_lifecycle;
mod sync_profiles;
mod vault;

fn registration_response(
    authenticator: &mut WebauthnAuthenticator<SoftPasskey>,
    origin: &Url,
    start: &Value,
) -> Value {
    let credential = authenticator
        .do_registration(
            origin.clone(),
            serde_json::from_value(json!({"publicKey":start["publicKey"]})).unwrap(),
        )
        .unwrap();
    json!({"challengeId":start["challengeId"],"credential":credential})
}

async fn rls_state() -> (StartedPostgres, AppState, AppState, Uuid, Uuid) {
    let (postgres, role_url) = start_amagi_rls_postgres().await;
    let admin = build_state(config(postgres.database_url(), false))
        .await
        .unwrap();
    let state = build_state(config(&role_url, false)).await.unwrap();
    let role_db = state.database.connection().unwrap();
    let owner = Uuid::now_v7();
    let other = Uuid::now_v7();
    for id in [owner, other] {
        let txn = role_db.begin().await.unwrap();
        set_current_user_id(&txn, CurrentUserId::new(id))
            .await
            .unwrap();
        users::ActiveModel {
            id: Set(id),
            status: Set("active".to_owned()),
            ..Default::default()
        }
        .insert(&txn)
        .await
        .unwrap();
        txn.commit().await.unwrap();
    }
    (postgres, admin, state, owner, other)
}

fn config(url: &str, auto_migrate: bool) -> ApiServerConfig {
    ApiServerConfig {
        database: serde_json::from_value(json!({"url":url,"auto_migrate":auto_migrate})).unwrap(),
        vault: VaultConfig {
            unlock_ttl_seconds: 60,
            ..VaultConfig::default()
        },
        ..ApiServerConfig::default()
    }
}

fn app_for(state: &AppState, user_id: Uuid) -> Router {
    let mut state = state.clone();
    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id });
    build_app(state)
}

async fn assertion_for(
    app: &Router,
    authenticator: &mut WebauthnAuthenticator<SoftPasskey>,
    origin: &Url,
    unlock_start: &str,
) -> Value {
    let response = call(app, "POST", unlock_start, Value::Null, 200).await;
    assert_eq!(response["publicKey"]["userVerification"], "required");
    let assertion = authenticator
        .do_authentication(
            origin.clone(),
            serde_json::from_value(json!({"publicKey": response["publicKey"]})).unwrap(),
        )
        .unwrap();
    json!({"challengeId":response["challengeId"],"credential":assertion})
}

async fn assert_error(
    app: &Router,
    method: &str,
    path: &str,
    payload: Value,
    status: u16,
    code: &str,
) {
    assert_eq!(
        call(app, method, path, payload, status).await["code"],
        code,
        "{method} {path}"
    );
}

async fn delete_passkey(app: &Router, path: &str, token: &str, status: u16) -> Value {
    let request = Request::builder()
        .method("DELETE")
        .uri(path)
        .header(header::AUTHORIZATION, "Bearer test")
        .header("x-amagi-oidc-source", "test")
        .header("x-amagi-vault-context", VAULT_CONTEXT)
        .header("x-amagi-step-up-token", token)
        .body(Body::empty())
        .unwrap();
    response(app, request, status).await
}

async fn call(app: &Router, method: &str, path: &str, payload: Value, status: u16) -> Value {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::AUTHORIZATION, "Bearer test")
        .header("x-amagi-oidc-source", "test")
        .header("x-amagi-vault-context", VAULT_CONTEXT);
    let body = if payload.is_null() {
        Body::empty()
    } else {
        request = request.header(header::CONTENT_TYPE, "application/json");
        Body::from(payload.to_string())
    };
    response(app, request.body(body).unwrap(), status).await
}

async fn response(app: &Router, request: Request<Body>, status: u16) -> Value {
    let method = request.method().clone();
    let path = request.uri().path().to_owned();
    let response = app.clone().oneshot(request).await.unwrap();
    let actual = response.status().as_u16();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    assert_eq!(
        actual,
        status,
        "{method} {path}: {}",
        String::from_utf8_lossy(&bytes)
    );
    serde_json::from_slice(&bytes).unwrap()
}

const NODES: &str = "/api/v1/nodes";
const BATCH: &str = "/api/v1/nodes/batch";
const PROFILES: &str = "/api/v1/sync-profiles";
const AUDIT: &str = "/api/v1/audit-events";

async fn normal_library(app: &Router, name: &str) -> (String, String) {
    let tree = call(
        app,
        "POST",
        LIBRARIES,
        json!({"kind":"normal","name":name}),
        201,
    )
    .await;
    (
        tree["library"]["id"].as_str().unwrap().to_owned(),
        tree["nodes"][0]["id"].as_str().unwrap().to_owned(),
    )
}

async fn create_test_node(
    app: &Router,
    library: &str,
    parent: &str,
    title: &str,
    url: Option<&str>,
    meta: Value,
) -> String {
    let value = call(
        app,
        "POST",
        &format!("{LIBRARIES}/{library}/nodes"),
        json!({
            "parentId": parent,
            "title": title,
            "nodeType": if url.is_some() { "bookmark" } else { "folder" },
            "url": url,
            "meta": meta,
        }),
        201,
    )
    .await;
    value["id"].as_str().unwrap().to_owned()
}

async fn events_of_type(app: &Router, event_type: &str) -> Vec<Value> {
    let path = format!("{AUDIT}?eventType={event_type}");
    serde_json::from_value(call(app, "GET", &path, Value::Null, 200).await).unwrap()
}

async fn deletion_status(app: &Router, path: &str) -> StatusCode {
    app.clone()
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri(path)
                .header(header::AUTHORIZATION, "Bearer test")
                .header("x-amagi-oidc-source", "test")
                .header("x-amagi-vault-context", VAULT_CONTEXT)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap()
        .status()
}

async fn call_with_headers(
    app: &Router,
    method: &str,
    path: &str,
    payload: Value,
    extra_headers: &[(&str, &str)],
    status: u16,
) -> Value {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::AUTHORIZATION, "Bearer test")
        .header("x-amagi-oidc-source", "test")
        .header("x-amagi-vault-context", VAULT_CONTEXT);
    for (name, value) in extra_headers {
        request = request.header(*name, *value);
    }
    let body = if payload.is_null() {
        Body::empty()
    } else {
        request = request.header(header::CONTENT_TYPE, "application/json");
        Body::from(payload.to_string())
    };
    response(app, request.body(body).unwrap(), status).await
}
