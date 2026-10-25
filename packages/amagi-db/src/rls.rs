use std::fmt;

use amagi_db_migration::session::{self, current_setting, current_user_id_expr};
use sea_orm::{
    ConnectionTrait, DatabaseTransaction,
    sea_query::{Expr, Func, Query},
};
use uuid::Uuid;

use crate::error::{DbError, DbResult};

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct CurrentUserId(Uuid);

#[derive(Clone, PartialEq, Eq)]
pub struct AuthLookupIdentity {
    source_key: String,
    oidc_subject: String,
    oidc_identity_key: Option<String>,
}

impl CurrentUserId {
    pub fn new(value: Uuid) -> Self {
        Self(value)
    }

    pub fn into_uuid(self) -> Uuid {
        self.0
    }
}

impl AuthLookupIdentity {
    pub fn for_oidc_identity_key(
        source_key: impl Into<String>,
        oidc_subject: impl Into<String>,
        oidc_identity_key: impl Into<String>,
    ) -> Self {
        Self {
            source_key: source_key.into(),
            oidc_subject: oidc_subject.into(),
            oidc_identity_key: Some(oidc_identity_key.into()),
        }
    }

    pub fn for_oidc_subject(
        source_key: impl Into<String>,
        oidc_subject: impl Into<String>,
    ) -> Self {
        Self {
            source_key: source_key.into(),
            oidc_subject: oidc_subject.into(),
            oidc_identity_key: None,
        }
    }

    pub fn source_key(&self) -> &str {
        &self.source_key
    }

    pub fn oidc_subject(&self) -> &str {
        &self.oidc_subject
    }

    pub fn oidc_identity_key(&self) -> Option<&str> {
        self.oidc_identity_key.as_deref()
    }
}

impl fmt::Debug for CurrentUserId {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_tuple("CurrentUserId")
            .field(&self.0)
            .finish()
    }
}

impl fmt::Debug for AuthLookupIdentity {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("AuthLookupIdentity")
            .field("source_key", &self.source_key)
            .field("oidc_subject", &"<redacted>")
            .field("oidc_identity_key", &"<redacted>")
            .finish()
    }
}

fn set_local_setting(key: &'static str, value: &str) -> Expr {
    Func::cust("set_config")
        .args([Expr::val(key), Expr::val(value), Expr::val(true)])
        .into()
}

pub async fn set_current_user_id(
    txn: &DatabaseTransaction,
    user_id: CurrentUserId,
) -> DbResult<()> {
    txn.execute(Query::select().expr(set_local_setting(
        session::CURRENT_USER_ID,
        &user_id.into_uuid().to_string(),
    )))
    .await
    .map(|_| ())
    .map_err(|_| DbError::Query)
}

pub async fn set_auth_lookup_identity(
    txn: &DatabaseTransaction,
    identity: &AuthLookupIdentity,
) -> DbResult<()> {
    txn.execute(
        Query::select()
            .expr(set_local_setting(
                session::OIDC_SOURCE,
                identity.source_key(),
            ))
            .expr(set_local_setting(
                session::OIDC_SUBJECT,
                identity.oidc_subject(),
            ))
            .expr(set_local_setting(
                session::OIDC_IDENTITY_KEY,
                identity.oidc_identity_key().unwrap_or_default(),
            )),
    )
    .await
    .map(|_| ())
    .map_err(|_| DbError::Query)
}

pub async fn current_user_id(txn: &DatabaseTransaction) -> DbResult<Option<Uuid>> {
    let row = txn
        .query_one(Query::select().expr_as(current_user_id_expr(), "current_user_id"))
        .await
        .map_err(|_| DbError::Query)?;

    Ok(row
        .as_ref()
        .and_then(|value| value.try_get::<Option<Uuid>>("", "current_user_id").ok())
        .flatten())
}

pub async fn current_auth_lookup_identity(
    txn: &DatabaseTransaction,
) -> DbResult<Option<AuthLookupIdentity>> {
    let row = txn
        .query_one(
            Query::select()
                .expr_as(current_setting(session::OIDC_SOURCE), "auth_oidc_source")
                .expr_as(current_setting(session::OIDC_SUBJECT), "auth_oidc_subject")
                .expr_as(
                    current_setting(session::OIDC_IDENTITY_KEY),
                    "auth_oidc_identity_key",
                ),
        )
        .await
        .map_err(|_| DbError::Query)?;

    let Some(row) = row.as_ref() else {
        return Ok(None);
    };

    let source_key = row
        .try_get::<Option<String>>("", "auth_oidc_source")
        .ok()
        .flatten();
    let oidc_subject = row
        .try_get::<Option<String>>("", "auth_oidc_subject")
        .ok()
        .flatten();
    let oidc_identity_key = row
        .try_get::<Option<String>>("", "auth_oidc_identity_key")
        .ok()
        .flatten();

    Ok(match (source_key, oidc_subject) {
        (Some(source_key), Some(oidc_subject)) => {
            let mut identity = AuthLookupIdentity::for_oidc_subject(source_key, oidc_subject);
            identity.oidc_identity_key = oidc_identity_key;
            Some(identity)
        }
        _ => None,
    })
}
