use uuid::Uuid;

use crate::{
    MergePlanStatus, MergePlanSummary, SyncResult,
    model::{PreviewSummaryView, SyncPreviewHistoryItemView, SyncPreviewHistoryQuery},
    plan_repository::{decode, read_enum},
    repository::{SyncRepository, now, parse_uuid},
    service::{SyncService, finish_read_txn},
};

impl SyncService {
    pub async fn list_sync_previews(
        &self,
        owner_user_id: Uuid,
        query: &SyncPreviewHistoryQuery,
    ) -> SyncResult<Vec<SyncPreviewHistoryItemView>> {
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
        let limit = query.limit.unwrap_or(20).clamp(1, 100) as u64;
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            let previews = SyncRepository::list_sync_previews(
                &txn,
                owner_user_id,
                library_id,
                peer_id,
                query.binding_id,
                limit,
            )
            .await?;
            let now = now();
            previews
                .into_iter()
                .map(|preview| {
                    let status = match read_enum(preview.status)? {
                        MergePlanStatus::Draft | MergePlanStatus::Ready
                            if preview.expires_at <= now =>
                        {
                            "expired"
                        }
                        MergePlanStatus::Draft => "conflicted",
                        MergePlanStatus::Ready => "pending",
                        MergePlanStatus::Applied | MergePlanStatus::Acked => "applied",
                        MergePlanStatus::Expired => "expired",
                    };
                    let summary: MergePlanSummary = decode(preview.summary_json)?;
                    Ok(SyncPreviewHistoryItemView {
                        id: preview.id.to_string(),
                        peer_id: preview.peer_id.to_string(),
                        browser_family: preview.browser_family,
                        resolved_name_snapshot: preview.resolved_name_snapshot,
                        library_id: preview.library_id.to_string(),
                        library_name: preview.library_name,
                        base_clock: preview.base_clock,
                        to_clock: preview.remote_clock,
                        status: status.to_owned(),
                        summary: PreviewSummaryView {
                            server_to_local: summary.local_creates
                                + summary.local_updates
                                + summary.local_moves
                                + summary.local_deletes,
                            local_to_server_accepted: summary.server_creates
                                + summary.server_updates
                                + summary.server_moves
                                + summary.server_deletes,
                            conflicts: summary.hard_conflict_count
                                - summary.resolved_conflict_count,
                        },
                        expires_at: preview.expires_at.to_rfc3339(),
                        created_at: preview.created_at.to_rfc3339(),
                        applied_at: preview.applied_at.map(|value| value.to_rfc3339()),
                    })
                })
                .collect()
        }
        .await;
        finish_read_txn(txn, result).await
    }
}
