use amagi_db::entities::{audit_events, libraries};
use sea_orm::{
    ConnectionTrait, FromQueryResult,
    sea_query::{Asterisk, Expr, ExprTrait, JoinType, Order, Query},
};
use uuid::Uuid;

use crate::{
    SyncError, SyncResult,
    model::{AuditEventQuery, AuditEventView},
    repository::parse_uuid,
    service::{SyncService, finish_read_txn},
};

impl SyncService {
    pub async fn list_audit_events(
        &self,
        owner_user_id: Uuid,
        query: &AuditEventQuery,
    ) -> SyncResult<Vec<AuditEventView>> {
        let library_id = query
            .library_id
            .as_deref()
            .map(|id| parse_uuid(id, "library_id_invalid", "libraryId"))
            .transpose()?;
        let peer_id = query
            .peer_id
            .as_deref()
            .map(|id| parse_uuid(id, "peer_id_invalid", "peerId"))
            .transpose()?;
        let limit = query.limit.unwrap_or(30).clamp(1, 100);
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            use audit_events::Column as Audit;
            use libraries::Column as Library;

            let event = |col| Expr::col((audit_events::Entity, col));
            let library = |col| Expr::col((libraries::Entity, col));
            let rows = txn
                .query_all(
                    Query::select()
                        .column((audit_events::Entity, Asterisk))
                        .expr_as(library(Library::Name), "library_name")
                        .from(audit_events::Entity)
                        .join(
                            JoinType::LeftJoin,
                            libraries::Entity,
                            library(Library::Id)
                                .eq(event(Audit::LibraryId))
                                .and(library(Library::OwnerUserId).eq(event(Audit::UserId)))
                                .and(library(Library::Kind).eq("normal")),
                        )
                        .and_where(event(Audit::UserId).eq(owner_user_id))
                        .and_where_option(
                            query
                                .event_type
                                .as_ref()
                                .map(|kind| event(Audit::EventType).eq(kind.clone())),
                        )
                        .and_where_option(library_id.map(|id| event(Audit::LibraryId).eq(id)))
                        .and_where_option(peer_id.map(|id| event(Audit::PeerId).eq(id)))
                        .order_by((audit_events::Entity, Audit::CreatedAt), Order::Desc)
                        .order_by((audit_events::Entity, Audit::Id), Order::Desc)
                        .limit(limit as u64),
                )
                .await
                .map_err(|_| SyncError::DatabaseQuery {
                    action: "list audit events",
                })?;
            rows.iter()
                .map(|row| {
                    let decode_error = |_| SyncError::DatabaseQuery {
                        action: "decode audit event",
                    };
                    let event = amagi_db::entities::audit_events::Model::from_query_result(row, "")
                        .map_err(decode_error)?;
                    Ok(AuditEventView {
                        id: event.id.to_string(),
                        event_type: event.event_type,
                        user_id: owner_user_id.to_string(),
                        spoke_id: event.spoke_id.map(|id| id.to_string()),
                        resolved_name_snapshot: event.resolved_name_snapshot,
                        peer_id: event.peer_id.map(|id| id.to_string()),
                        browser_family: event.browser_family_snapshot,
                        library_id: event.library_id.map(|id| id.to_string()),
                        library_name: row.try_get("", "library_name").map_err(decode_error)?,
                        payload: event.payload_json,
                        created_at: event.created_at.to_rfc3339(),
                    })
                })
                .collect()
        }
        .await;
        finish_read_txn(txn, result).await
    }
}
