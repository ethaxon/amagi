use crate::{
    CurrentUserId, DatabaseService, DbError, DbResult,
    entities::spokes::{ActiveModel, Column, Entity},
    set_current_user_id,
};
use sea_orm::{
    ActiveValue, DatabaseTransaction, DbErr, EntityTrait, Set, TransactionTrait,
    sea_query::OnConflict,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ClientApp {
    AmagiDashboard,
    AmagiExtension,
}

pub async fn observe(
    txn: &DatabaseTransaction,
    owner: Uuid,
    app: ClientApp,
    instance: Uuid,
    platform: Option<String>,
    browser: Option<String>,
    display_alias: ActiveValue<Option<String>>,
) -> Result<Uuid, DbErr> {
    let surface = match app {
        ClientApp::AmagiDashboard => "Dashboard",
        ClientApp::AmagiExtension => "Extension",
    };
    let app = match app {
        ClientApp::AmagiDashboard => "amagi-dashboard",
        ClientApp::AmagiExtension => "amagi-extension",
    };
    let mut conflict =
        OnConflict::columns([Column::UserId, Column::ClientApp, Column::InstallationId]);
    conflict.update_column(Column::LastSeenAt);
    if platform.is_some() {
        conflict.update_column(Column::Platform);
    }
    if browser.is_some() {
        conflict.update_column(Column::BrowserFamily);
    }
    if display_alias.is_set() {
        conflict.update_column(Column::DisplayAlias);
    }
    Entity::insert(ActiveModel {
        display_alias,
        user_id: Set(owner),
        client_app: Set(app.to_owned()),
        installation_id: Set(instance),
        spoke_name: Set([platform.as_deref(), browser.as_deref(), Some(surface)]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · ")),
        spoke_type: Set("unknown".into()),
        trust_level: Set("standard".into()),
        last_seen_at: Set(Some(chrono::Utc::now().fixed_offset())),
        platform: Set(platform.unwrap_or_else(|| "unknown".into())),
        browser_family: Set(browser),
        ..Default::default()
    })
    .on_conflict(conflict)
    .exec_with_returning(txn)
    .await
    .map(|row| row.id)
}

pub async fn observe_authenticated(
    database: &DatabaseService,
    owner: Uuid,
    app: ClientApp,
    instance: Uuid,
    platform: Option<String>,
    browser: Option<String>,
    display_alias: Option<String>,
) -> DbResult<()> {
    let txn = database
        .connection()
        .ok_or(DbError::Transaction)?
        .begin()
        .await
        .map_err(|_| DbError::Transaction)?;
    set_current_user_id(&txn, CurrentUserId::new(owner)).await?;
    observe(
        &txn,
        owner,
        app,
        instance,
        platform,
        browser,
        Set(display_alias),
    )
    .await
    .map_err(|_| DbError::Query)?;
    txn.commit().await.map_err(|_| DbError::Transaction)
}
