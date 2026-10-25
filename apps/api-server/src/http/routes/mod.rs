mod paths;
mod spoke_environment;
use axum::Router;

use crate::app::AppState;

pub mod auth;
pub mod client;
pub mod health;
pub mod openapi;
pub mod resources;
pub mod sync;
mod vault;

pub fn router() -> Router<AppState> {
    let v1 = Router::new()
        .merge(auth::router())
        .merge(client::router())
        .merge(resources::router())
        .merge(sync::router())
        .merge(vault::router());
    Router::new()
        .nest(paths::V1, v1)
        .nest("/api", openapi::router().merge(health::router()))
}
