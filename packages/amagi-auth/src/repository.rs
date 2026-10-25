use std::time::Duration;

use amagi_db::{
    AuthLookupIdentity, CurrentUserId, DatabaseService,
    entities::{auth_users, oidc_account_bindings, users},
    set_auth_lookup_identity, set_current_user_id,
};
use moka::future::Cache;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DatabaseTransaction, EntityTrait, FromQueryResult, QueryFilter,
    QuerySelect, Set, TransactionTrait, sea_query::Expr,
};
use uuid::Uuid;

use crate::{
    audit::AuthAuditWriter,
    error::{AuthError, AuthResult},
    principal::{AmagiPrincipal, ExternalOidcIdentity},
};

const USER_STATUS_ACTIVE: &str = "active";
const AUTH_USER_STATUS_ACTIVE: &str = "active";
const SUBJECT_CACHE_MAX_CAPACITY: u64 = 10_000;
const SUBJECT_CACHE_TTL: Duration = Duration::from_secs(60);

#[derive(Debug, Clone)]
pub struct AccountBindingRepository {
    database: DatabaseService,
    subject_cache: Cache<(String, String), AccountBindingRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq, FromQueryResult)]
pub struct AccountBindingRecord {
    auth_user_id: Uuid,
    user_id: Uuid,
    oidc_source: String,
    oidc_subject: String,
    oidc_identity_key: String,
}

#[derive(Debug)]
enum SubjectLookupError {
    NotFound,
    DatabaseUnavailable,
    DatabaseQuery { action: &'static str },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccountBindingResolution {
    Created(AmagiPrincipal),
    Reused(AmagiPrincipal),
}

impl AccountBindingRepository {
    pub fn new(database: DatabaseService) -> Self {
        Self {
            database,
            subject_cache: Cache::builder()
                .max_capacity(SUBJECT_CACHE_MAX_CAPACITY)
                .time_to_live(SUBJECT_CACHE_TTL)
                .build(),
        }
    }

    pub async fn invalidate_oidc_subject_cache(&self, source_key: &str, oidc_subject: &str) {
        self.subject_cache
            .invalidate(&(source_key.to_owned(), oidc_subject.to_owned()))
            .await;
    }

    pub async fn lookup_by_external_identity(
        &self,
        identity: &ExternalOidcIdentity,
    ) -> AuthResult<Option<AccountBindingRecord>> {
        let connection = self
            .database
            .connection()
            .ok_or(AuthError::DatabaseUnavailable)?;
        let txn = connection
            .begin()
            .await
            .map_err(|_| AuthError::DatabaseQuery {
                action: "start account binding lookup transaction",
            })?;

        set_auth_lookup_identity(
            &txn,
            &AuthLookupIdentity::for_oidc_identity_key(
                identity.source_key(),
                identity.oidc_subject(),
                identity.oidc_identity_key(),
            ),
        )
        .await
        .map_err(|_| AuthError::DatabaseQuery {
            action: "set account binding lookup identity",
        })?;

        let record = self.lookup_in_txn(&txn, identity).await?;

        txn.rollback().await.map_err(|_| AuthError::DatabaseQuery {
            action: "rollback account binding lookup transaction",
        })?;

        Ok(record)
    }

    pub async fn resolve_or_create(
        &self,
        identity: &ExternalOidcIdentity,
        audit_writer: &AuthAuditWriter,
    ) -> AuthResult<AccountBindingResolution> {
        let connection = self
            .database
            .connection()
            .ok_or(AuthError::DatabaseUnavailable)?;
        let txn = connection
            .begin()
            .await
            .map_err(|_| AuthError::DatabaseQuery {
                action: "start account binding transaction",
            })?;

        set_auth_lookup_identity(
            &txn,
            &AuthLookupIdentity::for_oidc_identity_key(
                identity.source_key(),
                identity.oidc_subject(),
                identity.oidc_identity_key(),
            ),
        )
        .await
        .map_err(|_| AuthError::DatabaseQuery {
            action: "set account binding lookup identity",
        })?;

        let mut stale_subject_key = None;
        let resolution = if let Some(record) = self.lookup_in_txn(&txn, identity).await? {
            if record.oidc_source != identity.source_key()
                || record.oidc_subject != identity.oidc_subject()
            {
                stale_subject_key = Some((record.oidc_source.clone(), record.oidc_subject.clone()));
            }
            set_current_user_id(&txn, CurrentUserId::new(record.user_id))
                .await
                .map_err(|_| AuthError::DatabaseQuery {
                    action: "set current user for existing binding",
                })?;

            self.touch_binding(&txn, identity).await?;

            let principal = record.into_principal(identity.clone());
            let _ = audit_writer
                .record_account_binding_reused(&txn, &principal)
                .await?;
            let _ = audit_writer
                .record_principal_resolved(&txn, &principal)
                .await?;

            AccountBindingResolution::Reused(principal)
        } else {
            let principal = self.insert_new_binding(&txn, identity).await?;
            let _ = audit_writer
                .record_account_binding_created(&txn, &principal)
                .await?;
            let _ = audit_writer
                .record_principal_resolved(&txn, &principal)
                .await?;

            AccountBindingResolution::Created(principal)
        };

        txn.commit().await.map_err(|_| AuthError::DatabaseQuery {
            action: "commit account binding transaction",
        })?;

        if let Some(old_key) = stale_subject_key {
            self.subject_cache.invalidate(&old_key).await;
        }
        let updated_record = AccountBindingRecord::from_principal(resolution.principal());
        self.subject_cache
            .insert(
                (
                    updated_record.oidc_source.clone(),
                    updated_record.oidc_subject.clone(),
                ),
                updated_record,
            )
            .await;

        Ok(resolution)
    }

    pub async fn lookup_by_oidc_subject(
        &self,
        source_key: &str,
        oidc_subject: &str,
    ) -> AuthResult<Option<AccountBindingRecord>> {
        let key = (source_key.to_owned(), oidc_subject.to_owned());
        match self
            .subject_cache
            .try_get_with(key, async {
                match self
                    .lookup_by_oidc_subject_from_db(source_key, oidc_subject)
                    .await
                {
                    Ok(Some(record)) => Ok(record),
                    Ok(None) => Err(SubjectLookupError::NotFound),
                    Err(AuthError::DatabaseUnavailable) => {
                        Err(SubjectLookupError::DatabaseUnavailable)
                    }
                    Err(AuthError::DatabaseQuery { action }) => {
                        Err(SubjectLookupError::DatabaseQuery { action })
                    }
                    Err(_) => Err(SubjectLookupError::DatabaseQuery {
                        action: "lookup oidc account binding by subject",
                    }),
                }
            })
            .await
        {
            Ok(record) => Ok(Some(record)),
            Err(error) => match error.as_ref() {
                SubjectLookupError::NotFound => Ok(None),
                SubjectLookupError::DatabaseUnavailable => Err(AuthError::DatabaseUnavailable),
                SubjectLookupError::DatabaseQuery { action } => {
                    Err(AuthError::DatabaseQuery { action })
                }
            },
        }
    }

    async fn lookup_by_oidc_subject_from_db(
        &self,
        source_key: &str,
        oidc_subject: &str,
    ) -> AuthResult<Option<AccountBindingRecord>> {
        let connection = self
            .database
            .connection()
            .ok_or(AuthError::DatabaseUnavailable)?;
        let txn = connection
            .begin()
            .await
            .map_err(|_| AuthError::DatabaseQuery {
                action: "start oidc subject lookup transaction",
            })?;

        set_auth_lookup_identity(
            &txn,
            &AuthLookupIdentity::for_oidc_subject(source_key, oidc_subject),
        )
        .await
        .map_err(|_| AuthError::DatabaseQuery {
            action: "set oidc subject lookup identity",
        })?;

        let record = oidc_account_bindings::Entity::find()
            .select_only()
            .columns([
                oidc_account_bindings::Column::AuthUserId,
                oidc_account_bindings::Column::UserId,
                oidc_account_bindings::Column::OidcSource,
                oidc_account_bindings::Column::OidcSubject,
                oidc_account_bindings::Column::OidcIdentityKey,
            ])
            .filter(oidc_account_bindings::Column::OidcSource.eq(source_key))
            .filter(oidc_account_bindings::Column::OidcSubject.eq(oidc_subject))
            .into_model::<AccountBindingRecord>()
            .one(&txn)
            .await
            .map_err(|_| AuthError::DatabaseQuery {
                action: "lookup oidc account binding by subject",
            })?;

        txn.rollback().await.map_err(|_| AuthError::DatabaseQuery {
            action: "rollback oidc subject lookup transaction",
        })?;

        Ok(record)
    }

    async fn lookup_in_txn(
        &self,
        txn: &DatabaseTransaction,
        identity: &ExternalOidcIdentity,
    ) -> AuthResult<Option<AccountBindingRecord>> {
        oidc_account_bindings::Entity::find()
            .select_only()
            .columns([
                oidc_account_bindings::Column::AuthUserId,
                oidc_account_bindings::Column::UserId,
                oidc_account_bindings::Column::OidcSource,
                oidc_account_bindings::Column::OidcSubject,
                oidc_account_bindings::Column::OidcIdentityKey,
            ])
            .filter(oidc_account_bindings::Column::OidcSource.eq(identity.source_key()))
            .filter(oidc_account_bindings::Column::OidcIdentityKey.eq(identity.oidc_identity_key()))
            .into_model::<AccountBindingRecord>()
            .one(txn)
            .await
            .map_err(|_| AuthError::DatabaseQuery {
                action: "lookup oidc account binding",
            })
    }

    async fn insert_new_binding(
        &self,
        txn: &DatabaseTransaction,
        identity: &ExternalOidcIdentity,
    ) -> AuthResult<AmagiPrincipal> {
        let user_id = Uuid::now_v7();
        let auth_user_id = Uuid::now_v7();
        let binding_id = Uuid::now_v7();

        set_current_user_id(txn, CurrentUserId::new(user_id))
            .await
            .map_err(|_| AuthError::DatabaseQuery {
                action: "set current user for new binding",
            })?;

        users::ActiveModel {
            id: Set(user_id),
            status: Set(USER_STATUS_ACTIVE.to_owned()),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| AuthError::DatabaseQuery {
            action: "insert user for new binding",
        })?;

        auth_users::ActiveModel {
            id: Set(auth_user_id),
            user_id: Set(user_id),
            status: Set(AUTH_USER_STATUS_ACTIVE.to_owned()),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| AuthError::DatabaseQuery {
            action: "insert auth_user for new binding",
        })?;

        oidc_account_bindings::ActiveModel {
            id: Set(binding_id),
            auth_user_id: Set(auth_user_id),
            user_id: Set(user_id),
            oidc_source: Set(identity.source_key().to_owned()),
            oidc_subject: Set(identity.oidc_subject().to_owned()),
            oidc_identity_key: Set(identity.oidc_identity_key().to_owned()),
            claims_snapshot_json: Set(identity.claims_snapshot().clone()),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| AuthError::DatabaseQuery {
            action: "insert oidc account binding",
        })?;

        self.touch_binding(txn, identity).await?;

        Ok(AmagiPrincipal::new(auth_user_id, user_id, identity.clone()))
    }

    async fn touch_binding(
        &self,
        txn: &DatabaseTransaction,
        identity: &ExternalOidcIdentity,
    ) -> AuthResult<()> {
        oidc_account_bindings::Entity::update_many()
            .col_expr(
                oidc_account_bindings::Column::OidcSubject,
                Expr::value(identity.oidc_subject().to_owned()),
            )
            .col_expr(
                oidc_account_bindings::Column::ClaimsSnapshotJson,
                Expr::value(identity.claims_snapshot().clone()),
            )
            .col_expr(
                oidc_account_bindings::Column::LastSeenAt,
                Expr::current_timestamp(),
            )
            .col_expr(
                oidc_account_bindings::Column::UpdatedAt,
                Expr::current_timestamp(),
            )
            .filter(oidc_account_bindings::Column::OidcSource.eq(identity.source_key()))
            .filter(oidc_account_bindings::Column::OidcIdentityKey.eq(identity.oidc_identity_key()))
            .exec(txn)
            .await
            .map_err(|_| AuthError::DatabaseQuery {
                action: "touch oidc account binding",
            })?;

        Ok(())
    }
}

impl AccountBindingRecord {
    pub fn auth_user_id(&self) -> Uuid {
        self.auth_user_id
    }

    pub fn user_id(&self) -> Uuid {
        self.user_id
    }

    pub fn oidc_source(&self) -> &str {
        &self.oidc_source
    }

    pub fn oidc_subject(&self) -> &str {
        &self.oidc_subject
    }

    fn from_principal(principal: &AmagiPrincipal) -> Self {
        let external = principal.external_identity();
        Self {
            auth_user_id: principal.auth_user_id(),
            user_id: principal.user_id(),
            oidc_source: external.source_key().to_owned(),
            oidc_subject: external.oidc_subject().to_owned(),
            oidc_identity_key: external.oidc_identity_key().to_owned(),
        }
    }

    fn into_principal(self, external_identity: ExternalOidcIdentity) -> AmagiPrincipal {
        AmagiPrincipal::new(self.auth_user_id, self.user_id, external_identity)
    }
}

impl AccountBindingResolution {
    pub fn principal(&self) -> &AmagiPrincipal {
        match self {
            Self::Created(principal) | Self::Reused(principal) => principal,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn subject_cache_serves_hits_and_clears_on_invalidation() {
        let repository = AccountBindingRepository::new(DatabaseService::default());
        let record = AccountBindingRecord {
            auth_user_id: Uuid::now_v7(),
            user_id: Uuid::now_v7(),
            oidc_source: "primary".to_owned(),
            oidc_subject: "sub-123".to_owned(),
            oidc_identity_key: "sub-123".to_owned(),
        };

        // Without a DB connection, a cold lookup attempts DB access and does not cache the error.
        assert!(matches!(
            repository
                .lookup_by_oidc_subject("primary", "sub-123")
                .await,
            Err(AuthError::DatabaseUnavailable)
        ));

        // Once populated in cache, lookup succeeds without hitting the DB.
        repository
            .subject_cache
            .insert(("primary".to_owned(), "sub-123".to_owned()), record.clone())
            .await;
        let cached = repository
            .lookup_by_oidc_subject("primary", "sub-123")
            .await
            .expect("cache hit avoids database")
            .expect("cached record is present");
        assert_eq!(cached, record);

        // Cloned repositories share the same cache state.
        let cloned = repository.clone();
        let cached_from_clone = cloned
            .lookup_by_oidc_subject("primary", "sub-123")
            .await
            .expect("cloned repository shares cache")
            .expect("cached record is present");
        assert_eq!(cached_from_clone, record);

        // Invalidating evicts the entry so the next lookup falls back to the DB.
        repository
            .invalidate_oidc_subject_cache("primary", "sub-123")
            .await;
        assert!(matches!(
            repository
                .lookup_by_oidc_subject("primary", "sub-123")
                .await,
            Err(AuthError::DatabaseUnavailable)
        ));
    }
}
