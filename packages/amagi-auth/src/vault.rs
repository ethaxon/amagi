use std::{
    fmt,
    hash::Hash,
    time::{Duration, Instant},
};

use amagi_config::{ApiServerConfig, ConfigResult};
use amagi_db::{
    CurrentUserId, DatabaseService,
    entities::{
        audit_events, libraries, users, vault_recovery_codes, vault_totp_credentials,
        vault_unlock_sessions, webauthn_credentials,
    },
    set_current_user_id,
};
use chrono::{DateTime, FixedOffset, SecondsFormat, TimeDelta, Utc};
use moka::sync::Cache;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseTransaction, EntityTrait,
    PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, QueryTrait, Set, SqlErr,
    TransactionTrait,
    sea_query::{Func, LockType, Query},
};
use serde_json::{Value, json};
use uuid::Uuid;
use webauthn_rs::prelude::{
    AttestationMetadata, AuthenticationResult, Credential, Passkey, PublicKeyCredential,
    RegisterPublicKeyCredential,
};
use webauthn_rs_core::proto::{AuthenticationState, RegistrationState};

use crate::{
    TotpDisableResponse, TotpRecoveryCodesResponse, TotpSetupFinishRequest,
    TotpSetupFinishResponse, TotpSetupStartRequest, TotpSetupStartResponse, TotpStatusView,
    TotpStepUpResponse, TotpVerifyRequest, VaultAuthError, VaultAuthResult,
    VaultLibraryLockResponse, VaultUnlockFinishRequest, VaultUnlockSessionView,
    VaultUnlockStartRequest, VaultUnlockStartResponse, WebAuthnCredentialDeleteResponse,
    WebAuthnCredentialView, WebAuthnRegisterFinishRequest, WebAuthnRegisterStartRequest,
    WebAuthnRegisterStartResponse, WebAuthnStepUpFinishRequest, WebAuthnStepUpFinishResponse,
    WebAuthnStepUpStartRequest, WebAuthnStepUpStartResponse,
    vault_totp::{
        MAX_FAILED_TOTP_ATTEMPTS, ParsedTotpCredential, RECOVERY_CODE_COUNT, TOTP_ALGORITHM_NAME,
        TOTP_DIGITS, TOTP_LOCKOUT_DURATION, TOTP_PERIOD_SECONDS, generate_recovery_codes,
        generate_totp_secret, matches_recovery_code, parse_verify_request, verify_totp_code,
    },
    vault_webauthn::{ResolvedRpCeremony, WebAuthnOriginPolicy},
};

const CHALLENGE_TTL: Duration = Duration::from_secs(300);
const TOTP_SETUP_TTL: Duration = Duration::from_secs(600);
const STEP_UP_TOKEN_TTL: Duration = Duration::from_secs(300);
const MAX_PENDING_CHALLENGES: u64 = 4096;
const EXPIRED_UNLOCK_SESSION_CLEANUP_LIMIT: u64 = 100;
const AUTH_METHOD_WEBAUTHN: &str = "webauthn";
const AUTH_METHOD_TOTP: &str = "totp";
const AUTH_METHOD_RECOVERY_CODE: &str = "recovery_code";

#[derive(Debug, Clone)]
pub struct VaultAuthService {
    database: DatabaseService,
    origin_policy: WebAuthnOriginPolicy,
    unlock_ttl: TimeDelta,
    registrations: ChallengeStore<(Uuid, Uuid), PendingRegistration>,
    unlocks: ChallengeStore<(Uuid, Uuid, Uuid), PendingAuthentication>,
    passkey_step_ups: ChallengeStore<(Uuid, Uuid), PendingAuthentication>,
    totp_setups: ChallengeStore<(Uuid, Uuid), PendingTotpSetup>,
    /// Unified single-use step-up tokens issued by either WebAuthn or TOTP/recovery verification.
    step_up_tokens: ChallengeStore<(Uuid, Uuid), ()>,
}

#[derive(Debug, Clone)]
struct PendingRegistration {
    ceremony: ResolvedRpCeremony,
    state: RegistrationState,
    nickname: Option<String>,
    authorized_by_step_up: bool,
}

#[derive(Debug, Clone)]
struct PendingAuthentication {
    ceremony: ResolvedRpCeremony,
    state: AuthenticationState,
}

#[derive(Debug, Clone)]
struct PendingTotpSetup {
    secret_bytes: Vec<u8>,
    authorized_by_step_up: bool,
}

#[derive(Debug, Clone, Copy)]
struct VerifiedTotpOutcome {
    method: &'static str,
    recovery_codes_remaining: usize,
}

#[derive(Clone)]
struct ChallengeStore<K, V> {
    entries: Cache<K, (Instant, V)>,
    ttl: Duration,
}

impl<K, V> fmt::Debug for ChallengeStore<K, V> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("ChallengeStore")
            .field("ttl", &self.ttl)
            .finish_non_exhaustive()
    }
}

impl<K: Hash + Eq + Send + Sync + 'static, V: Clone + Send + Sync + 'static> ChallengeStore<K, V> {
    fn new(ttl: Duration) -> Self {
        Self {
            entries: Cache::builder()
                .max_capacity(MAX_PENDING_CHALLENGES)
                .time_to_live(ttl)
                .build(),
            ttl,
        }
    }

    fn insert(&self, key: K, value: V) {
        self.entries.insert(key, (Instant::now() + self.ttl, value));
    }

    fn consume(&self, key: &K) -> Option<V> {
        // Removal is atomic and can return an expired entry pending cache maintenance.
        self.entries
            .remove(key)
            .filter(|(deadline, _)| Instant::now() < *deadline)
            .map(|(_, value)| value)
    }
}

impl VaultAuthService {
    pub fn new(database: DatabaseService, config: &ApiServerConfig) -> ConfigResult<Self> {
        let origin_policy = WebAuthnOriginPolicy::from_config(config)?;
        Ok(Self {
            database,
            origin_policy,
            unlock_ttl: TimeDelta::seconds(config.vault.unlock_ttl_seconds as i64),
            registrations: ChallengeStore::new(CHALLENGE_TTL),
            unlocks: ChallengeStore::new(CHALLENGE_TTL),
            passkey_step_ups: ChallengeStore::new(CHALLENGE_TTL),
            totp_setups: ChallengeStore::new(TOTP_SETUP_TTL),
            step_up_tokens: ChallengeStore::new(STEP_UP_TOKEN_TTL),
        })
    }

    pub fn caller_origin_allowed(&self, origin: Option<&str>) -> bool {
        self.origin_policy.resolve_caller_origin(origin).is_ok()
    }

    pub async fn list_credentials(
        &self,
        user_id: Uuid,
        caller_origin: Option<&str>,
    ) -> VaultAuthResult<Vec<WebAuthnCredentialView>> {
        let txn = self.begin_owner_txn(user_id).await?;
        let credentials = credentials_for_user(user_id)
            .order_by_desc(webauthn_credentials::Column::CreatedAt)
            .order_by_desc(webauthn_credentials::Column::Id)
            .all(&txn)
            .await
            .map_err(|_| db_error("list passkeys"))?;
        txn.rollback()
            .await
            .map_err(|_| db_error("end passkey list"))?;
        Ok(credentials
            .into_iter()
            .map(|credential| self.credential_view(credential, caller_origin))
            .collect())
    }

    pub async fn start_registration(
        &self,
        user_id: Uuid,
        caller_origin: Option<&str>,
        request: WebAuthnRegisterStartRequest,
    ) -> VaultAuthResult<WebAuthnRegisterStartResponse> {
        let nickname = normalize_nickname(request.nickname)?;
        let caller = self.origin_policy.resolve_caller_origin(caller_origin)?;
        let mode = request.rp_mode.unwrap_or_default();
        let ceremony = self.origin_policy.registration_ceremony(&caller, mode)?;

        let txn = self.begin_owner_txn(user_id).await?;
        let exclude = credentials_for_user(user_id)
            .select_only()
            .column(webauthn_credentials::Column::CredentialId)
            .into_tuple::<Vec<u8>>()
            .all(&txn)
            .await
            .map_err(|_| db_error("load existing passkey IDs"))?
            .into_iter()
            .map(Into::into)
            .collect::<Vec<_>>();
        let totp_enabled = has_totp_enabled(&txn, user_id).await?;
        txn.rollback()
            .await
            .map_err(|_| db_error("end passkey lookup"))?;

        let authorized_by_step_up = !exclude.is_empty() || totp_enabled;
        if authorized_by_step_up {
            self.consume_step_up_token(
                user_id,
                request.step_up_token.as_deref(),
                VaultAuthError::PasskeyStepUpRequired,
            )?;
        }
        let account_name = user_id.to_string();
        let (public_key, state) = ceremony.start_registration(
            user_id,
            &account_name,
            (!exclude.is_empty()).then_some(exclude),
        )?;
        let challenge_id = Uuid::now_v7();
        let rp_id = ceremony.rp_id.clone();
        let origin = ceremony.origin.clone();
        let rp_mode = ceremony.mode;
        self.registrations.insert(
            (challenge_id, user_id),
            PendingRegistration {
                ceremony,
                state,
                nickname,
                authorized_by_step_up,
            },
        );
        Ok(WebAuthnRegisterStartResponse {
            challenge_id,
            rp_id,
            origin,
            rp_mode,
            public_key,
        })
    }

    pub async fn finish_registration(
        &self,
        user_id: Uuid,
        caller_origin: Option<&str>,
        request: WebAuthnRegisterFinishRequest,
    ) -> VaultAuthResult<WebAuthnCredentialView> {
        let pending = self
            .registrations
            .consume(&(request.challenge_id, user_id))
            .ok_or(VaultAuthError::ChallengeExpired)?;
        let nickname = normalize_nickname(request.nickname)?.or(pending.nickname);
        let response: RegisterPublicKeyCredential = serde_json::from_value(request.credential)
            .map_err(|_| VaultAuthError::VerificationFailed)?;
        let ceremony = self
            .origin_policy
            .finish_ceremony(&pending.ceremony, &response.response.client_data_json)?;
        let passkey = ceremony.finish_registration(&response, &pending.state)?;
        let public_key = passkey
            .get_public_key()
            .get_openssl_pkey()
            .and_then(|key| key.public_key_to_der().map_err(Into::into))
            .map_err(|_| VaultAuthError::Encoding)?;
        let passkey_json = serde_json::to_value(&passkey).map_err(|_| VaultAuthError::Encoding)?;
        let credential = Credential::from(passkey);
        let aaguid = match credential.attestation.metadata {
            AttestationMetadata::Packed { aaguid } | AttestationMetadata::Tpm { aaguid, .. }
                if !aaguid.is_nil() =>
            {
                Some(aaguid)
            }
            _ => None,
        };
        let transport_hints = credential
            .transports
            .or(response.response.transports)
            .unwrap_or_default();
        let transports = serde_json::to_value(transport_hints)
            .and_then(serde_json::from_value::<Vec<String>>)
            .map_err(|_| VaultAuthError::Encoding)?
            .into_iter()
            .filter(|transport| transport != "unknown")
            .collect();

        let txn = self.begin_owner_txn(user_id).await?;
        lock_owner_row(&txn, user_id).await?;
        if !pending.authorized_by_step_up
            && (credentials_for_user(user_id)
                .count(&txn)
                .await
                .map_err(|_| db_error("recheck first passkey registration"))?
                > 0
                || has_totp_enabled(&txn, user_id).await?)
        {
            return Err(VaultAuthError::PasskeyStepUpRequired);
        }
        let row = webauthn_credentials::ActiveModel {
            id: Set(Uuid::now_v7()),
            user_id: Set(user_id),
            credential_id: Set(credential.cred_id.as_slice().to_vec()),
            public_key: Set(public_key),
            passkey_json: Set(passkey_json),
            sign_count: Set(i64::from(credential.counter)),
            transports: Set(transports),
            aaguid: Set(aaguid),
            nickname: Set(nickname),
            rp_id: Set(Some(ceremony.rp_id.clone())),
            origin: Set(Some(ceremony.origin.clone())),
            ..Default::default()
        }
        .insert(&txn)
        .await
        .map_err(|error| match error.sql_err() {
            Some(SqlErr::UniqueConstraintViolation(_)) => VaultAuthError::VerificationFailed,
            _ => db_error("save passkey"),
        })?;
        audit(
            &txn,
            user_id,
            None,
            "webauthn.registered",
            json!({
                "credentialId": row.id,
                "rpId": ceremony.rp_id,
                "origin": ceremony.origin,
            }),
        )
        .await?;
        txn.commit()
            .await
            .map_err(|_| db_error("commit passkey registration"))?;
        Ok(self.credential_view(row, caller_origin.or(Some(ceremony.origin.as_str()))))
    }

    pub async fn delete_credential(
        &self,
        user_id: Uuid,
        id: Uuid,
        step_up_token: Option<&str>,
    ) -> VaultAuthResult<WebAuthnCredentialDeleteResponse> {
        self.consume_step_up_token(
            user_id,
            step_up_token,
            VaultAuthError::PasskeyStepUpRequired,
        )?;
        let txn = self.begin_owner_txn(user_id).await?;
        let deleted = webauthn_credentials::Entity::delete_by_id(id)
            .filter(webauthn_credentials::Column::UserId.eq(user_id))
            .exec(&txn)
            .await
            .map_err(|_| db_error("delete passkey"))?;
        if deleted.rows_affected == 0 {
            return Err(VaultAuthError::CredentialNotFound);
        }
        audit(
            &txn,
            user_id,
            None,
            "webauthn.credential.deleted",
            json!({ "credentialId": id }),
        )
        .await?;
        txn.commit()
            .await
            .map_err(|_| db_error("commit passkey deletion"))?;
        Ok(WebAuthnCredentialDeleteResponse { deleted: true, id })
    }

    pub async fn start_unlock(
        &self,
        user_id: Uuid,
        library_id: Uuid,
        caller_origin: Option<&str>,
        request: VaultUnlockStartRequest,
    ) -> VaultAuthResult<VaultUnlockStartResponse> {
        let caller = self.origin_policy.resolve_caller_origin(caller_origin)?;
        let txn = self.begin_owner_txn(user_id).await?;
        owned_vault(&txn, user_id, library_id, false).await?;
        let (public_key, pending) = self
            .start_authentication(&txn, user_id, &caller, request.rp_id.as_deref())
            .await?;
        let challenge_id = Uuid::now_v7();
        let rp_id = pending.ceremony.rp_id.clone();
        let match_mode = pending.ceremony.mode;
        audit(
            &txn,
            user_id,
            Some(library_id),
            "vault.step_up.started",
            json!({ "libraryId": library_id, "rpId": rp_id }),
        )
        .await?;
        txn.commit()
            .await
            .map_err(|_| db_error("commit vault step-up start"))?;
        self.unlocks
            .insert((challenge_id, user_id, library_id), pending);
        Ok(VaultUnlockStartResponse {
            challenge_id,
            library_id,
            rp_id,
            match_mode,
            public_key,
        })
    }

    async fn start_authentication(
        &self,
        txn: &DatabaseTransaction,
        user_id: Uuid,
        caller: &crate::vault_webauthn::CallerOrigin,
        requested_rp_id: Option<&str>,
    ) -> VaultAuthResult<(Value, PendingAuthentication)> {
        let rows = credentials_for_user(user_id)
            .all(txn)
            .await
            .map_err(|_| db_error("load passkeys for authentication"))?;
        if rows.is_empty() {
            return Err(VaultAuthError::PasskeyRequired);
        }
        let rp_ids: Vec<String> = rows
            .iter()
            .map(|row| {
                self.origin_policy
                    .effective_credential_rp_id(row.rp_id.as_deref())
                    .to_owned()
            })
            .collect();
        let (ceremony, matching_indices) =
            self.origin_policy
                .authentication_ceremony(caller, &rp_ids, requested_rp_id)?;
        let passkeys: Vec<Passkey> = matching_indices
            .into_iter()
            .map(|index| serde_json::from_value(rows[index].passkey_json.clone()))
            .collect::<Result<_, _>>()
            .map_err(|_| VaultAuthError::Encoding)?;
        let (public_key, state) = ceremony.start_authentication(&passkeys)?;
        Ok((public_key, PendingAuthentication { ceremony, state }))
    }

    pub async fn start_passkey_step_up(
        &self,
        user_id: Uuid,
        caller_origin: Option<&str>,
        request: WebAuthnStepUpStartRequest,
    ) -> VaultAuthResult<WebAuthnStepUpStartResponse> {
        let caller = self.origin_policy.resolve_caller_origin(caller_origin)?;
        let txn = self.begin_owner_txn(user_id).await?;
        let (public_key, pending) = self
            .start_authentication(&txn, user_id, &caller, request.rp_id.as_deref())
            .await?;
        let challenge_id = Uuid::now_v7();
        let rp_id = pending.ceremony.rp_id.clone();
        let match_mode = pending.ceremony.mode;
        audit(
            &txn,
            user_id,
            None,
            "webauthn.step_up.started",
            json!({ "rpId": rp_id }),
        )
        .await?;
        txn.commit()
            .await
            .map_err(|_| db_error("commit passkey step-up start"))?;
        self.passkey_step_ups
            .insert((challenge_id, user_id), pending);
        Ok(WebAuthnStepUpStartResponse {
            challenge_id,
            rp_id,
            match_mode,
            public_key,
        })
    }

    pub async fn finish_passkey_step_up(
        &self,
        user_id: Uuid,
        request: WebAuthnStepUpFinishRequest,
    ) -> VaultAuthResult<WebAuthnStepUpFinishResponse> {
        let pending = self
            .passkey_step_ups
            .consume(&(request.challenge_id, user_id));
        let crypto = match pending {
            Some(pending) => {
                self.verify_assertion_off_lock(user_id, request.credential, pending)
                    .await
            }
            None => Err(VaultAuthError::VerificationFailed),
        };
        let txn = self.begin_owner_txn(user_id).await?;
        let verification = match crypto {
            Ok((rp_id, result)) => {
                self.commit_verified_assertion(&txn, user_id, &rp_id, &result)
                    .await
            }
            Err(error) => Err(error),
        };
        let (event_type, payload) = match verification {
            Ok(()) => ("webauthn.step_up.succeeded", json!({})),
            Err(VaultAuthError::VerificationFailed) => (
                "webauthn.step_up.failed",
                json!({ "code": VaultAuthError::VerificationFailed.code() }),
            ),
            Err(error) => return Err(error),
        };
        audit(&txn, user_id, None, event_type, payload).await?;
        txn.commit()
            .await
            .map_err(|_| db_error("commit passkey step-up finish"))?;
        verification?;

        let (step_up_token, expires_at) = self.issue_step_up_token(user_id);
        Ok(WebAuthnStepUpFinishResponse {
            step_up_token,
            expires_at,
        })
    }

    pub async fn finish_unlock(
        &self,
        user_id: Uuid,
        library_id: Uuid,
        context: Uuid,
        request: VaultUnlockFinishRequest,
    ) -> VaultAuthResult<VaultUnlockSessionView> {
        let pending = self
            .unlocks
            .consume(&(request.challenge_id, user_id, library_id))
            .ok_or(VaultAuthError::ChallengeExpired)?;
        // Run synchronous OpenSSL WebAuthn signature verification outside DB transactions/locks.
        let crypto = self
            .verify_assertion_off_lock(user_id, request.credential, pending)
            .await;

        let txn = self.begin_owner_txn(user_id).await?;
        owned_vault(&txn, user_id, library_id, true).await?;

        let verification = match crypto {
            Ok((rp_id, result)) => {
                self.commit_verified_assertion(&txn, user_id, &rp_id, &result)
                    .await
            }
            Err(error) => Err(error),
        };
        match verification {
            Ok(()) => {}
            Err(VaultAuthError::VerificationFailed) => {
                audit(
                    &txn,
                    user_id,
                    Some(library_id),
                    "vault.unlock.failed",
                    json!({
                        "libraryId": library_id,
                        "authMethod": AUTH_METHOD_WEBAUTHN,
                        "code": VaultAuthError::VerificationFailed.code(),
                    }),
                )
                .await?;
                txn.commit()
                    .await
                    .map_err(|_| db_error("commit failed vault unlock audit"))?;
                return Err(VaultAuthError::VerificationFailed);
            }
            Err(error) => return Err(error),
        }

        let view = self
            .create_unlock_session(
                &txn,
                user_id,
                library_id,
                context,
                AUTH_METHOD_WEBAUTHN,
                vec!["hwk".to_owned(), "user".to_owned()],
            )
            .await?;
        txn.commit()
            .await
            .map_err(|_| db_error("commit vault unlock"))?;
        Ok(view)
    }

    pub async fn get_totp_status(&self, user_id: Uuid) -> VaultAuthResult<TotpStatusView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let status = load_totp_status(&txn, user_id).await?;
        txn.rollback()
            .await
            .map_err(|_| db_error("end totp status lookup"))?;
        Ok(status)
    }

    pub async fn start_totp_setup(
        &self,
        user_id: Uuid,
        request: TotpSetupStartRequest,
    ) -> VaultAuthResult<TotpSetupStartResponse> {
        let txn = self.begin_owner_txn(user_id).await?;
        if has_totp_enabled(&txn, user_id).await? {
            return Err(VaultAuthError::TotpAlreadyEnabled);
        }
        let passkey_count = credentials_for_user(user_id)
            .count(&txn)
            .await
            .map_err(|_| db_error("count passkeys for totp setup"))?;
        let user_row = users::Entity::find_by_id(user_id)
            .one(&txn)
            .await
            .map_err(|_| db_error("load user for totp setup"))?;
        txn.rollback()
            .await
            .map_err(|_| db_error("end totp setup lookup"))?;

        let authorized_by_step_up = passkey_count > 0;
        if authorized_by_step_up {
            self.consume_step_up_token(
                user_id,
                request.step_up_token.as_deref(),
                VaultAuthError::VaultStepUpRequired,
            )?;
        }

        let account_label = user_row
            .and_then(|row| row.email.or(row.display_name))
            .filter(|value| !value.trim().is_empty())
            .unwrap_or_else(|| user_id.to_string());
        let generated = generate_totp_secret(&self.origin_policy.rp_name, &account_label)?;
        let setup_id = Uuid::now_v7();
        let expires_at = (Utc::now() + TOTP_SETUP_TTL).fixed_offset();
        self.totp_setups.insert(
            (setup_id, user_id),
            PendingTotpSetup {
                secret_bytes: generated.secret_bytes,
                authorized_by_step_up,
            },
        );
        Ok(TotpSetupStartResponse {
            setup_id,
            secret: generated.secret_base32,
            otpauth_uri: generated.otpauth_uri,
            issuer: generated.issuer,
            account_name: generated.account_name,
            digits: TOTP_DIGITS,
            period_seconds: TOTP_PERIOD_SECONDS,
            expires_at: timestamp(expires_at),
        })
    }

    pub async fn finish_totp_setup(
        &self,
        user_id: Uuid,
        request: TotpSetupFinishRequest,
    ) -> VaultAuthResult<TotpSetupFinishResponse> {
        let pending = self
            .totp_setups
            .consume(&(request.setup_id, user_id))
            .ok_or(VaultAuthError::TotpSetupExpired)?;
        let matched_step = verify_totp_code(
            &pending.secret_bytes,
            TOTP_DIGITS,
            TOTP_PERIOD_SECONDS,
            TOTP_ALGORITHM_NAME,
            &request.code,
        )?
        .ok_or(VaultAuthError::TotpVerificationFailed)?;

        let txn = self.begin_owner_txn(user_id).await?;
        lock_owner_row(&txn, user_id).await?;
        if has_totp_enabled(&txn, user_id).await? {
            return Err(VaultAuthError::TotpAlreadyEnabled);
        }
        if !pending.authorized_by_step_up
            && credentials_for_user(user_id)
                .count(&txn)
                .await
                .map_err(|_| db_error("recheck passkeys for totp setup"))?
                > 0
        {
            return Err(VaultAuthError::VaultStepUpRequired);
        }

        let now = db_now(&txn).await?;
        let row = vault_totp_credentials::ActiveModel {
            id: Set(Uuid::now_v7()),
            user_id: Set(user_id),
            secret_bytes: Set(pending.secret_bytes),
            digits: Set(i16::from(TOTP_DIGITS)),
            period_seconds: Set(
                i16::try_from(TOTP_PERIOD_SECONDS).map_err(|_| VaultAuthError::Encoding)?
            ),
            algorithm: Set(TOTP_ALGORITHM_NAME.to_owned()),
            last_used_step: Set(Some(matched_step as i64)),
            last_used_at: Set(Some(now)),
            failed_attempts: Set(0),
            locked_until: Set(None),
            created_at: Set(now),
            updated_at: Set(now),
        }
        .insert(&txn)
        .await
        .map_err(|error| match error.sql_err() {
            Some(SqlErr::UniqueConstraintViolation(_)) => VaultAuthError::TotpAlreadyEnabled,
            _ => db_error("save totp credential"),
        })?;

        let recovery_codes = replace_recovery_codes(&txn, user_id).await?;
        audit(
            &txn,
            user_id,
            None,
            "totp.registered",
            json!({ "recoveryCodesIssued": recovery_codes.len() }),
        )
        .await?;
        txn.commit()
            .await
            .map_err(|_| db_error("commit totp setup"))?;

        let (step_up_token, step_up_expires_at) = self.issue_step_up_token(user_id);
        let status = TotpStatusView {
            enabled: true,
            created_at: Some(timestamp(row.created_at)),
            last_used_at: row.last_used_at.map(timestamp),
            recovery_codes_remaining: recovery_codes.len(),
            recovery_codes_total: recovery_codes.len(),
        };
        Ok(TotpSetupFinishResponse {
            status,
            recovery_codes,
            step_up_token,
            step_up_expires_at,
        })
    }

    pub async fn totp_step_up(
        &self,
        user_id: Uuid,
        request: TotpVerifyRequest,
    ) -> VaultAuthResult<TotpStepUpResponse> {
        let parsed = parse_verify_request(&request)?;
        let txn = self.begin_owner_txn(user_id).await?;
        let outcome = self.verify_totp_or_recovery(&txn, user_id, &parsed).await;
        match outcome {
            Ok(verified) => {
                audit(
                    &txn,
                    user_id,
                    None,
                    "totp.step_up.succeeded",
                    json!({
                        "method": verified.method,
                        "recoveryCodesRemaining": verified.recovery_codes_remaining,
                    }),
                )
                .await?;
                txn.commit()
                    .await
                    .map_err(|_| db_error("commit totp step-up"))?;
                let (step_up_token, expires_at) = self.issue_step_up_token(user_id);
                Ok(TotpStepUpResponse {
                    step_up_token,
                    expires_at,
                    method: verified.method,
                    recovery_codes_remaining: verified.recovery_codes_remaining,
                })
            }
            Err(
                error @ (VaultAuthError::TotpVerificationFailed | VaultAuthError::TotpRateLimited),
            ) => {
                audit(
                    &txn,
                    user_id,
                    None,
                    "totp.step_up.failed",
                    json!({ "code": error.code() }),
                )
                .await?;
                txn.commit()
                    .await
                    .map_err(|_| db_error("commit failed totp step-up"))?;
                Err(error)
            }
            Err(error) => Err(error),
        }
    }

    pub async fn unlock_with_totp(
        &self,
        user_id: Uuid,
        library_id: Uuid,
        context: Uuid,
        request: TotpVerifyRequest,
    ) -> VaultAuthResult<VaultUnlockSessionView> {
        let parsed = parse_verify_request(&request)?;
        let txn = self.begin_owner_txn(user_id).await?;
        owned_vault(&txn, user_id, library_id, true).await?;

        let verified = match self.verify_totp_or_recovery(&txn, user_id, &parsed).await {
            Ok(verified) => verified,
            Err(
                error @ (VaultAuthError::TotpVerificationFailed | VaultAuthError::TotpRateLimited),
            ) => {
                let auth_method = match parsed {
                    ParsedTotpCredential::TotpCode(_) => AUTH_METHOD_TOTP,
                    ParsedTotpCredential::RecoveryCode(_) => AUTH_METHOD_RECOVERY_CODE,
                };
                audit(
                    &txn,
                    user_id,
                    Some(library_id),
                    "vault.unlock.failed",
                    json!({
                        "libraryId": library_id,
                        "authMethod": auth_method,
                        "code": error.code(),
                    }),
                )
                .await?;
                txn.commit()
                    .await
                    .map_err(|_| db_error("commit failed totp vault unlock"))?;
                return Err(error);
            }
            Err(error) => return Err(error),
        };

        let amr = if verified.method == AUTH_METHOD_RECOVERY_CODE {
            vec!["recovery".to_owned()]
        } else {
            vec!["otp".to_owned()]
        };
        let view = self
            .create_unlock_session(&txn, user_id, library_id, context, verified.method, amr)
            .await?;
        txn.commit()
            .await
            .map_err(|_| db_error("commit totp vault unlock"))?;
        Ok(view)
    }

    pub async fn regenerate_recovery_codes(
        &self,
        user_id: Uuid,
        step_up_token: Option<&str>,
    ) -> VaultAuthResult<TotpRecoveryCodesResponse> {
        self.consume_step_up_token(user_id, step_up_token, VaultAuthError::VaultStepUpRequired)?;
        let txn = self.begin_owner_txn(user_id).await?;
        lock_owner_row(&txn, user_id).await?;
        if !has_totp_enabled(&txn, user_id).await? {
            return Err(VaultAuthError::TotpRequired);
        }
        let recovery_codes = replace_recovery_codes(&txn, user_id).await?;
        let total = recovery_codes.len();
        audit(
            &txn,
            user_id,
            None,
            "totp.recovery_codes.regenerated",
            json!({ "recoveryCodesIssued": total }),
        )
        .await?;
        txn.commit()
            .await
            .map_err(|_| db_error("commit recovery code regeneration"))?;
        Ok(TotpRecoveryCodesResponse {
            recovery_codes,
            recovery_codes_remaining: total,
            recovery_codes_total: total,
        })
    }

    pub async fn disable_totp(
        &self,
        user_id: Uuid,
        step_up_token: Option<&str>,
    ) -> VaultAuthResult<TotpDisableResponse> {
        self.consume_step_up_token(user_id, step_up_token, VaultAuthError::VaultStepUpRequired)?;
        let txn = self.begin_owner_txn(user_id).await?;
        lock_owner_row(&txn, user_id).await?;
        let deleted = vault_totp_credentials::Entity::delete_many()
            .filter(vault_totp_credentials::Column::UserId.eq(user_id))
            .exec(&txn)
            .await
            .map_err(|_| db_error("delete totp credential"))?;
        if deleted.rows_affected == 0 {
            return Err(VaultAuthError::TotpRequired);
        }
        vault_recovery_codes::Entity::delete_many()
            .filter(vault_recovery_codes::Column::UserId.eq(user_id))
            .exec(&txn)
            .await
            .map_err(|_| db_error("delete recovery codes"))?;
        audit(&txn, user_id, None, "totp.disabled", json!({})).await?;
        txn.commit()
            .await
            .map_err(|_| db_error("commit totp disable"))?;
        Ok(TotpDisableResponse { disabled: true })
    }

    async fn verify_totp_or_recovery(
        &self,
        txn: &DatabaseTransaction,
        user_id: Uuid,
        credential: &ParsedTotpCredential<'_>,
    ) -> VaultAuthResult<VerifiedTotpOutcome> {
        let row = vault_totp_credentials::Entity::find()
            .filter(vault_totp_credentials::Column::UserId.eq(user_id))
            .lock_exclusive()
            .one(txn)
            .await
            .map_err(|_| db_error("lock totp credential"))?
            .ok_or(VaultAuthError::TotpRequired)?;

        let now = db_now(txn).await?;
        if row.locked_until.is_some_and(|until| until > now) {
            return Err(VaultAuthError::TotpRateLimited);
        }

        match credential {
            ParsedTotpCredential::TotpCode(code) => {
                let digits = u8::try_from(row.digits).map_err(|_| VaultAuthError::Encoding)?;
                let period =
                    u16::try_from(row.period_seconds).map_err(|_| VaultAuthError::Encoding)?;
                let matched_step =
                    verify_totp_code(&row.secret_bytes, digits, period, &row.algorithm, code)?;
                let valid_step = matched_step.and_then(|step| {
                    let step_i64 = i64::try_from(step).ok()?;
                    if row.last_used_step.is_some_and(|last| step_i64 <= last) {
                        None
                    } else {
                        Some(step_i64)
                    }
                });
                let Some(accepted_step) = valid_step else {
                    record_failed_totp_attempt(txn, &row, now).await?;
                    return Err(VaultAuthError::TotpVerificationFailed);
                };
                vault_totp_credentials::ActiveModel {
                    id: Set(row.id),
                    last_used_step: Set(Some(accepted_step)),
                    last_used_at: Set(Some(now)),
                    failed_attempts: Set(0),
                    locked_until: Set(None),
                    ..Default::default()
                }
                .update(txn)
                .await
                .map_err(|_| db_error("update verified totp credential"))?;

                let remaining = count_unused_recovery_codes(txn, user_id).await?;
                Ok(VerifiedTotpOutcome {
                    method: AUTH_METHOD_TOTP,
                    recovery_codes_remaining: remaining,
                })
            }
            ParsedTotpCredential::RecoveryCode(candidate) => {
                let unused = vault_recovery_codes::Entity::find()
                    .filter(vault_recovery_codes::Column::UserId.eq(user_id))
                    .filter(vault_recovery_codes::Column::UsedAt.is_null())
                    .lock_exclusive()
                    .all(txn)
                    .await
                    .map_err(|_| db_error("load unused recovery codes"))?;
                let matched = unused.iter().find(|entry| {
                    matches_recovery_code(&entry.code_salt, &entry.code_hash, candidate)
                });
                let Some(entry) = matched else {
                    record_failed_totp_attempt(txn, &row, now).await?;
                    return Err(VaultAuthError::TotpVerificationFailed);
                };
                vault_recovery_codes::ActiveModel {
                    id: Set(entry.id),
                    used_at: Set(Some(now)),
                    ..Default::default()
                }
                .update(txn)
                .await
                .map_err(|_| db_error("mark recovery code used"))?;
                vault_totp_credentials::ActiveModel {
                    id: Set(row.id),
                    last_used_at: Set(Some(now)),
                    failed_attempts: Set(0),
                    locked_until: Set(None),
                    ..Default::default()
                }
                .update(txn)
                .await
                .map_err(|_| db_error("update totp state after recovery"))?;

                Ok(VerifiedTotpOutcome {
                    method: AUTH_METHOD_RECOVERY_CODE,
                    recovery_codes_remaining: unused.len().saturating_sub(1),
                })
            }
        }
    }

    async fn create_unlock_session(
        &self,
        txn: &DatabaseTransaction,
        user_id: Uuid,
        library_id: Uuid,
        context: Uuid,
        auth_method: &'static str,
        amr: Vec<String>,
    ) -> VaultAuthResult<VaultUnlockSessionView> {
        let created_at = db_now(txn).await?;
        cleanup_expired_unlock_sessions(txn, user_id, created_at).await?;
        let session = vault_unlock_sessions::ActiveModel {
            id: Set(Uuid::now_v7()),
            user_id: Set(user_id),
            library_id: Set(library_id),
            auth_context_json: Set(json!({ "authMethod": auth_method,"vaultContext":context })),
            acr: Set(Some(
                if auth_method == AUTH_METHOD_WEBAUTHN {
                    "phr"
                } else {
                    "aal2"
                }
                .to_owned(),
            )),
            amr: Set(amr),
            expires_at: Set(created_at + self.unlock_ttl),
            created_at: Set(created_at),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| db_error("insert vault unlock session"))?;
        let expires_at = timestamp(session.expires_at);
        audit(
            txn,
            user_id,
            Some(library_id),
            "vault.unlock.succeeded",
            json!({
                "libraryId": library_id,
                "unlockSessionId": session.id,
                "authMethod": auth_method,
                "expiresAt": expires_at,
                "ttlSeconds": self.unlock_ttl.num_seconds(),
            }),
        )
        .await?;
        Ok(VaultUnlockSessionView {
            unlock_session_id: session.id,
            library_id,
            auth_method,
            acr: session.acr,
            amr: session.amr,
            expires_at,
            created_at: timestamp(session.created_at),
        })
    }

    async fn verify_assertion_off_lock(
        &self,
        user_id: Uuid,
        assertion: Value,
        pending: PendingAuthentication,
    ) -> VaultAuthResult<(String, AuthenticationResult)> {
        let origin_policy = self.origin_policy.clone();
        tokio::task::spawn_blocking(move || {
            let assertion: PublicKeyCredential = serde_json::from_value(assertion)
                .map_err(|_| VaultAuthError::VerificationFailed)?;
            let ceremony = origin_policy
                .finish_ceremony(&pending.ceremony, &assertion.response.client_data_json)?;
            let result = ceremony.finish_authentication(&assertion, &pending.state)?;
            if !result.user_verified()
                || assertion
                    .get_user_unique_id()
                    .is_some_and(|id| id != user_id.as_bytes())
            {
                return Err(VaultAuthError::VerificationFailed);
            }
            Ok((ceremony.rp_id, result))
        })
        .await
        .map_err(|_| VaultAuthError::VerificationFailed)?
    }

    async fn commit_verified_assertion(
        &self,
        txn: &DatabaseTransaction,
        user_id: Uuid,
        rp_id: &str,
        result: &AuthenticationResult,
    ) -> VaultAuthResult<()> {
        // Recheck against the locked row because another ceremony may have advanced
        // the counter or deleted the credential after this challenge was issued.
        let row = credentials_for_user(user_id)
            .filter(
                webauthn_credentials::Column::CredentialId.eq(result.cred_id().as_slice().to_vec()),
            )
            .lock_exclusive()
            .one(txn)
            .await
            .map_err(|_| db_error("lock verified passkey"))?
            .ok_or(VaultAuthError::VerificationFailed)?;
        if self
            .origin_policy
            .effective_credential_rp_id(row.rp_id.as_deref())
            != rp_id
        {
            return Err(VaultAuthError::VerificationFailed);
        }
        let counter = i64::from(result.counter());
        if (counter > 0 || row.sign_count > 0) && counter <= row.sign_count {
            return Err(VaultAuthError::VerificationFailed);
        }
        let mut passkey: Passkey =
            serde_json::from_value(row.passkey_json).map_err(|_| VaultAuthError::Encoding)?;
        match passkey.update_credential(result) {
            Some(false) => return Ok(()),
            Some(true) => {}
            None => return Err(VaultAuthError::VerificationFailed),
        }
        webauthn_credentials::ActiveModel {
            id: Set(row.id),
            passkey_json: Set(serde_json::to_value(&passkey).map_err(|_| VaultAuthError::Encoding)?),
            sign_count: Set(counter),
            ..Default::default()
        }
        .update(txn)
        .await
        .map_err(|_| db_error("update verified passkey"))?;
        Ok(())
    }

    pub async fn lock(
        &self,
        user_id: Uuid,
        library_id: Uuid,
    ) -> VaultAuthResult<VaultLibraryLockResponse> {
        let txn = self.begin_owner_txn(user_id).await?;
        owned_vault(&txn, user_id, library_id, true).await?;
        let active = vault_unlock_sessions::active_for_user(user_id)
            .filter(vault_unlock_sessions::Column::LibraryId.eq(library_id))
            .select_only()
            .column(vault_unlock_sessions::Column::Id)
            .into_query();
        vault_unlock_sessions::Entity::update_many()
            .col_expr(
                vault_unlock_sessions::Column::RevokedAt,
                Func::cust("statement_timestamp").into(),
            )
            .filter(vault_unlock_sessions::Column::Id.in_subquery(active))
            .exec(&txn)
            .await
            .map_err(|_| db_error("revoke vault unlock sessions"))?;
        audit(
            &txn,
            user_id,
            Some(library_id),
            "vault.locked",
            json!({ "libraryId": library_id }),
        )
        .await?;
        txn.commit()
            .await
            .map_err(|_| db_error("commit vault lock"))?;
        Ok(VaultLibraryLockResponse {
            library_id,
            locked: true,
        })
    }

    fn issue_step_up_token(&self, user_id: Uuid) -> (String, String) {
        let token = Uuid::new_v4();
        let expires_at = (Utc::now() + STEP_UP_TOKEN_TTL).fixed_offset();
        self.step_up_tokens.insert((token, user_id), ());
        (token.to_string(), timestamp(expires_at))
    }

    fn consume_step_up_token(
        &self,
        user_id: Uuid,
        token: Option<&str>,
        missing_error: VaultAuthError,
    ) -> VaultAuthResult<()> {
        let Some(token) = token.and_then(|value| Uuid::try_parse(value).ok()) else {
            return Err(missing_error);
        };
        if self.step_up_tokens.consume(&(token, user_id)).is_some() {
            Ok(())
        } else {
            Err(missing_error)
        }
    }

    fn credential_view(
        &self,
        credential: webauthn_credentials::Model,
        caller_origin: Option<&str>,
    ) -> WebAuthnCredentialView {
        let rp_id = self
            .origin_policy
            .effective_credential_rp_id(credential.rp_id.as_deref())
            .to_owned();
        let origin = self
            .origin_policy
            .effective_credential_origin(credential.origin.as_deref())
            .to_owned();
        let availability = self
            .origin_policy
            .evaluate_availability(&rp_id, &origin, caller_origin);
        WebAuthnCredentialView {
            id: credential.id,
            nickname: credential.nickname,
            transports: credential.transports,
            rp_id,
            origin,
            availability,
            created_at: timestamp(credential.created_at),
            updated_at: timestamp(credential.updated_at),
        }
    }

    async fn begin_owner_txn(&self, user_id: Uuid) -> VaultAuthResult<DatabaseTransaction> {
        let connection = self
            .database
            .connection()
            .ok_or(VaultAuthError::DatabaseUnavailable)?;
        let txn = connection
            .begin()
            .await
            .map_err(|_| db_error("start owner transaction"))?;
        set_current_user_id(&txn, CurrentUserId::new(user_id))
            .await
            .map_err(|_| db_error("set transaction owner"))?;
        Ok(txn)
    }
}

async fn lock_owner_row(txn: &DatabaseTransaction, user_id: Uuid) -> VaultAuthResult<()> {
    users::Entity::find_by_id(user_id)
        .select_only()
        .column(users::Column::Id)
        .lock(LockType::NoKeyUpdate)
        .into_tuple::<Uuid>()
        .one(txn)
        .await
        .map_err(|_| db_error("lock vault factor owner"))?
        .ok_or_else(|| db_error("find vault factor owner"))?;
    Ok(())
}

async fn db_now(txn: &DatabaseTransaction) -> VaultAuthResult<DateTime<FixedOffset>> {
    txn.query_one(Query::select().expr_as(Func::cust("statement_timestamp"), "now"))
        .await
        .map_err(|_| db_error("read database time"))?
        .ok_or_else(|| db_error("read database time"))?
        .try_get("", "now")
        .map_err(|_| db_error("decode database time"))
}

async fn has_totp_enabled(txn: &DatabaseTransaction, user_id: Uuid) -> VaultAuthResult<bool> {
    Ok(vault_totp_credentials::Entity::find()
        .filter(vault_totp_credentials::Column::UserId.eq(user_id))
        .count(txn)
        .await
        .map_err(|_| db_error("check totp status"))?
        > 0)
}

async fn load_totp_status(
    txn: &DatabaseTransaction,
    user_id: Uuid,
) -> VaultAuthResult<TotpStatusView> {
    let row = vault_totp_credentials::Entity::find()
        .filter(vault_totp_credentials::Column::UserId.eq(user_id))
        .one(txn)
        .await
        .map_err(|_| db_error("load totp credential"))?;
    let Some(row) = row else {
        return Ok(TotpStatusView {
            enabled: false,
            created_at: None,
            last_used_at: None,
            recovery_codes_remaining: 0,
            recovery_codes_total: 0,
        });
    };
    let total = vault_recovery_codes::Entity::find()
        .filter(vault_recovery_codes::Column::UserId.eq(user_id))
        .count(txn)
        .await
        .map_err(|_| db_error("count total recovery codes"))? as usize;
    let remaining = count_unused_recovery_codes(txn, user_id).await?;
    Ok(TotpStatusView {
        enabled: true,
        created_at: Some(timestamp(row.created_at)),
        last_used_at: row.last_used_at.map(timestamp),
        recovery_codes_remaining: remaining,
        recovery_codes_total: total,
    })
}

async fn count_unused_recovery_codes(
    txn: &DatabaseTransaction,
    user_id: Uuid,
) -> VaultAuthResult<usize> {
    Ok(vault_recovery_codes::Entity::find()
        .filter(vault_recovery_codes::Column::UserId.eq(user_id))
        .filter(vault_recovery_codes::Column::UsedAt.is_null())
        .count(txn)
        .await
        .map_err(|_| db_error("count unused recovery codes"))? as usize)
}

async fn cleanup_expired_unlock_sessions(
    txn: &DatabaseTransaction,
    user_id: Uuid,
    now: DateTime<FixedOffset>,
) -> VaultAuthResult<()> {
    let expired_ids = vault_unlock_sessions::Entity::find()
        .select_only()
        .column(vault_unlock_sessions::Column::Id)
        .filter(vault_unlock_sessions::Column::UserId.eq(user_id))
        .filter(vault_unlock_sessions::Column::ExpiresAt.lt(now))
        .order_by_asc(vault_unlock_sessions::Column::ExpiresAt)
        .limit(EXPIRED_UNLOCK_SESSION_CLEANUP_LIMIT)
        .into_query();
    vault_unlock_sessions::Entity::delete_many()
        .filter(vault_unlock_sessions::Column::UserId.eq(user_id))
        .filter(vault_unlock_sessions::Column::Id.in_subquery(expired_ids))
        .exec(txn)
        .await
        .map_err(|_| db_error("clean up expired vault unlock sessions"))?;
    Ok(())
}

async fn replace_recovery_codes(
    txn: &DatabaseTransaction,
    user_id: Uuid,
) -> VaultAuthResult<Vec<String>> {
    vault_recovery_codes::Entity::delete_many()
        .filter(vault_recovery_codes::Column::UserId.eq(user_id))
        .exec(txn)
        .await
        .map_err(|_| db_error("clear previous recovery codes"))?;
    let generated = generate_recovery_codes(RECOVERY_CODE_COUNT);
    let mut display_codes = Vec::with_capacity(generated.len());
    let mut models = Vec::with_capacity(generated.len());
    for entry in generated {
        display_codes.push(entry.display);
        models.push(vault_recovery_codes::ActiveModel {
            id: Set(Uuid::now_v7()),
            user_id: Set(user_id),
            code_salt: Set(entry.salt),
            code_hash: Set(entry.hash),
            used_at: Set(None),
            ..Default::default()
        });
    }
    if !models.is_empty() {
        vault_recovery_codes::Entity::insert_many(models)
            .exec_without_returning(txn)
            .await
            .map_err(|_| db_error("batch insert recovery codes"))?;
    }
    Ok(display_codes)
}

async fn record_failed_totp_attempt(
    txn: &DatabaseTransaction,
    row: &vault_totp_credentials::Model,
    now: DateTime<FixedOffset>,
) -> VaultAuthResult<()> {
    let next_attempts = row.failed_attempts.saturating_add(1);
    let (failed_attempts, locked_until) = if next_attempts >= MAX_FAILED_TOTP_ATTEMPTS {
        (0, Some(now + TOTP_LOCKOUT_DURATION))
    } else {
        (next_attempts, None)
    };
    vault_totp_credentials::ActiveModel {
        id: Set(row.id),
        failed_attempts: Set(failed_attempts),
        locked_until: Set(locked_until),
        ..Default::default()
    }
    .update(txn)
    .await
    .map_err(|_| db_error("record failed totp attempt"))?;
    Ok(())
}

async fn owned_vault(
    txn: &DatabaseTransaction,
    user_id: Uuid,
    library_id: Uuid,
    serialize_session_writes: bool,
) -> VaultAuthResult<()> {
    let query = libraries::Entity::find_by_id(library_id)
        .filter(libraries::Column::OwnerUserId.eq(user_id))
        .filter(libraries::Column::Kind.eq("vault"))
        .select_only()
        .column(libraries::Column::Id);
    // Serialize session creation and revocation while allowing foreign-key checks
    // from bookmark transactions already holding a shared session lock.
    let query = if serialize_session_writes {
        query.lock(LockType::NoKeyUpdate)
    } else {
        query
    };
    query
        .into_tuple::<Uuid>()
        .one(txn)
        .await
        .map_err(|_| db_error("check vault ownership"))?
        .ok_or(VaultAuthError::LibraryNotFound)?;
    Ok(())
}

fn credentials_for_user(user_id: Uuid) -> sea_orm::Select<webauthn_credentials::Entity> {
    webauthn_credentials::Entity::find().filter(webauthn_credentials::Column::UserId.eq(user_id))
}

fn normalize_nickname(nickname: Option<String>) -> VaultAuthResult<Option<String>> {
    let Some(nickname) = nickname
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return Ok(None);
    };
    if nickname.chars().count() > 120 || nickname.contains('\0') {
        return Err(VaultAuthError::InvalidNickname);
    }
    Ok(Some(nickname.to_owned()))
}

fn timestamp(value: DateTime<FixedOffset>) -> String {
    value.to_utc().to_rfc3339_opts(SecondsFormat::AutoSi, true)
}

async fn audit(
    txn: &DatabaseTransaction,
    user_id: Uuid,
    library_id: Option<Uuid>,
    event_type: &'static str,
    payload: Value,
) -> VaultAuthResult<()> {
    audit_events::ActiveModel {
        id: Set(Uuid::now_v7()),
        user_id: Set(Some(user_id)),
        library_id: Set(library_id),
        event_type: Set(event_type.to_owned()),
        payload_json: Set(payload),
        ..Default::default()
    }
    .insert(txn)
    .await
    .map_err(|_| db_error("write vault authentication audit event"))?;
    Ok(())
}

fn db_error(action: &'static str) -> VaultAuthError {
    VaultAuthError::DatabaseQuery { action }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn challenges_are_single_use_and_bound_to_user_and_library() {
        let store = ChallengeStore::new(CHALLENGE_TTL);
        let (challenge, owner, library) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
        let key = (challenge, owner, library);
        store.insert(key, "state");
        assert!(
            store
                .consume(&(challenge, Uuid::now_v7(), library))
                .is_none()
        );
        assert!(store.consume(&(challenge, owner, Uuid::now_v7())).is_none());
        std::thread::scope(|scope| {
            let first = scope.spawn(|| store.consume(&key).is_some());
            let second = scope.spawn(|| store.consume(&key).is_some());
            assert_ne!(first.join().unwrap(), second.join().unwrap());
        });
    }

    #[test]
    fn expired_challenges_cannot_be_consumed() {
        let store = ChallengeStore::new(CHALLENGE_TTL);
        store
            .entries
            .insert(1, (Instant::now() - Duration::from_secs(1), "state"));
        assert!(store.consume(&1).is_none());
    }

    #[tokio::test]
    async fn credential_deletion_rejects_an_expired_step_up_before_database_lookup() {
        let database = DatabaseService::initialize(&amagi_config::DatabaseConfig::default()).await;
        let service = VaultAuthService::new(database, &ApiServerConfig::default()).unwrap();
        let user = Uuid::now_v7();
        let token = Uuid::new_v4();
        service
            .step_up_tokens
            .entries
            .insert((token, user), (Instant::now() - Duration::from_secs(1), ()));
        let result = service
            .delete_credential(user, Uuid::now_v7(), Some(&token.to_string()))
            .await;
        let Err(error) = result else {
            panic!("expired step-up authorized credential deletion");
        };
        assert_eq!(error.http_status_code(), 403);
        assert_eq!(error.code(), "passkey_step_up_required");
    }

    #[test]
    fn nickname_limits_apply_after_trimming_and_count_unicode_characters() {
        assert_eq!(
            normalize_nickname(Some("  Touch ID  ".to_owned()))
                .unwrap()
                .as_deref(),
            Some("Touch ID")
        );
        assert_eq!(normalize_nickname(Some(" ".to_owned())).unwrap(), None);
        assert!(normalize_nickname(Some("🔑".repeat(120))).is_ok());
        assert!(matches!(
            normalize_nickname(Some("🔑".repeat(121))),
            Err(VaultAuthError::InvalidNickname)
        ));
    }
}
