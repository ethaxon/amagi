use axum::Router;

use crate::app::AppState;

pub mod auth;
pub mod client;
pub mod dashboard;
pub mod health;
pub mod openapi;
pub mod sync;

pub fn router() -> Router<AppState> {
    Router::new()
        .merge(auth::router())
        .merge(client::router())
        .merge(dashboard::router())
        .merge(openapi::router())
        .merge(sync::router())
        .merge(health::router())
}
