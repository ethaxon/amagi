use sea_orm_migration::{
    prelude::*,
    sea_query::{Condition, Expr, IntoIden, PostgresQueryBuilder, Query, QueryBuilder},
};

use crate::{
    defs::{
        AuditEvents, BookmarkMeta, BookmarkNodes, Libraries, OidcAccountBindings, Spokes,
        SyncPeers, SyncProfiles,
    },
    schema::pg_identifier,
    session::{self, current_setting, current_user_id_expr},
};

// SeaQuery builds the predicates but has no PostgreSQL policy DDL.
pub async fn apply_rls_sql(
    manager: &SchemaManager<'_>,
    statements: Vec<String>,
) -> Result<(), DbErr> {
    for statement in statements {
        manager
            .get_connection()
            .execute_unprepared(&statement)
            .await?;
    }

    Ok(())
}

pub fn owner_scoped_policy_sql<T: IntoIden>(
    table: T,
    policy_name: &'static str,
    predicate: Condition,
) -> String {
    let table_name = pg_identifier(table);
    let policy_name = pg_identifier(policy_name);
    let predicate_sql = render_condition(predicate);

    format!(
        "ALTER TABLE {table_name} ENABLE ROW LEVEL SECURITY; ALTER TABLE {table_name} FORCE ROW \
         LEVEL SECURITY; CREATE POLICY {policy_name} ON {table_name} USING ({predicate_sql}) \
         WITH CHECK ({predicate_sql});"
    )
}

pub fn select_policy_sql<T: IntoIden>(
    table: T,
    policy_name: &'static str,
    predicate: Condition,
) -> String {
    let table_name = pg_identifier(table);
    let policy_name = pg_identifier(policy_name);
    let predicate_sql = render_condition(predicate);

    format!("CREATE POLICY {policy_name} ON {table_name} FOR SELECT USING ({predicate_sql});")
}

pub fn owner_match_condition<T: IntoIden + Copy, C: IntoIden + Copy>(
    table: T,
    owner_col: C,
) -> Condition {
    Condition::all().add(Expr::col((table, owner_col)).eq(current_user_id_expr()))
}

pub fn library_owner_exists_condition<T: IntoIden + Copy, C: IntoIden + Copy>(
    table: T,
    library_col: C,
) -> Condition {
    Condition::all().add(Expr::exists(
        Query::select()
            .expr(Expr::val(1))
            .from(Libraries::Table)
            .cond_where(
                Condition::all()
                    .add(
                        Expr::col((Libraries::Table, Libraries::Id))
                            .eq(Expr::col((table, library_col))),
                    )
                    .add(
                        Expr::col((Libraries::Table, Libraries::OwnerUserId))
                            .eq(current_user_id_expr()),
                    ),
            )
            .take(),
    ))
}

pub fn peer_owner_condition<T: IntoIden + Copy, C: IntoIden + Copy>(
    table: T,
    peer_col: C,
) -> Condition {
    Condition::all().add(Expr::exists(
        Query::select()
            .expr(Expr::val(1))
            .from(SyncPeers::Table)
            .cond_where(
                Condition::all()
                    .add(
                        Expr::col((SyncPeers::Table, SyncPeers::Id))
                            .eq(Expr::col((table, peer_col))),
                    )
                    .add(owner_match_condition(
                        SyncPeers::Table,
                        SyncPeers::OwnerUserId,
                    )),
            )
            .take(),
    ))
}

pub fn bookmark_node_owner_condition<T: IntoIden + Copy, C: IntoIden + Copy>(
    table: T,
    node_col: C,
) -> Condition {
    Condition::all().add(Expr::exists(
        Query::select()
            .expr(Expr::val(1))
            .from(BookmarkNodes::Table)
            .cond_where(
                Condition::all()
                    .add(
                        Expr::col((BookmarkNodes::Table, BookmarkNodes::Id))
                            .eq(Expr::col((table, node_col))),
                    )
                    .add(library_owner_exists_condition(
                        BookmarkNodes::Table,
                        BookmarkNodes::LibraryId,
                    )),
            )
            .take(),
    ))
}

pub fn bookmark_meta_owner_condition() -> Condition {
    bookmark_node_owner_condition(BookmarkMeta::Table, BookmarkMeta::NodeId)
}

pub fn sync_profile_owner_condition<T: IntoIden + Copy, C: IntoIden + Copy>(
    table: T,
    profile_col: C,
) -> Condition {
    Condition::all().add(Expr::exists(
        Query::select()
            .expr(Expr::val(1))
            .from(SyncProfiles::Table)
            .cond_where(
                Condition::all()
                    .add(
                        Expr::col((SyncProfiles::Table, SyncProfiles::Id))
                            .eq(Expr::col((table, profile_col))),
                    )
                    .add(
                        Expr::col((SyncProfiles::Table, SyncProfiles::UserId))
                            .eq(current_user_id_expr()),
                    ),
            )
            .take(),
    ))
}

pub fn sync_reconciliation_policies() -> Vec<String> {
    use crate::defs::{
        SyncBindingObservations as Base, SyncMergePlans as Plan, SyncPeerBindings as Binding,
    };

    let binding = owner_match_condition(Binding::Table, Binding::OwnerUserId)
        .add(peer_owner_condition(Binding::Table, Binding::PeerId))
        .add(library_owner_exists_condition(
            Binding::Table,
            Binding::LibraryId,
        ))
        .add(
            Condition::any()
                .add(Expr::col((Binding::Table, Binding::ProfileId)).is_null())
                .add(sync_profile_owner_condition(
                    Binding::Table,
                    Binding::ProfileId,
                )),
        )
        .add(Expr::exists(
            Query::select()
                .expr(Expr::val(1))
                .from(BookmarkNodes::Table)
                .and_where(
                    Expr::col((BookmarkNodes::Table, BookmarkNodes::Id))
                        .eq(Expr::col((Binding::Table, Binding::RemoteSubtreeRootId))),
                )
                .and_where(
                    Expr::col((BookmarkNodes::Table, BookmarkNodes::LibraryId))
                        .eq(Expr::col((Binding::Table, Binding::LibraryId))),
                )
                .take(),
        ));
    let binding_lookup = |condition| {
        Expr::exists(
            Query::select()
                .expr(Expr::val(1))
                .from(Binding::Table)
                .cond_where(condition)
                .take(),
        )
    };
    let base = owner_match_condition(Base::Table, Base::OwnerUserId).add(binding_lookup(
        Condition::all().add(
            Expr::col((Binding::Table, Binding::Id)).eq(Expr::col((Base::Table, Base::BindingId))),
        ),
    ));
    let plan = owner_match_condition(Plan::Table, Plan::OwnerUserId)
        .add(sync_profile_owner_condition(Plan::Table, Plan::ProfileId))
        .add(binding_lookup(
            Condition::all()
                .add(
                    Expr::col((Binding::Table, Binding::Id))
                        .eq(Expr::col((Plan::Table, Plan::BindingId))),
                )
                .add(
                    Expr::col((Binding::Table, Binding::PeerId))
                        .eq(Expr::col((Plan::Table, Plan::PeerId))),
                )
                .add(
                    Expr::col((Binding::Table, Binding::LibraryId))
                        .eq(Expr::col((Plan::Table, Plan::LibraryId))),
                ),
        ));
    vec![
        owner_scoped_policy_sql(
            Binding::Table,
            "sync_peer_bindings_owner_isolation",
            binding,
        ),
        owner_scoped_policy_sql(
            Base::Table,
            "sync_binding_observations_owner_isolation",
            base,
        ),
        owner_scoped_policy_sql(Plan::Table, "sync_merge_plans_owner_isolation", plan),
    ]
}

pub fn audit_events_owner_condition() -> Condition {
    Condition::any()
        .add(owner_match_condition(
            AuditEvents::Table,
            AuditEvents::UserId,
        ))
        .add(
            Condition::all().add(Expr::exists(
                Query::select()
                    .expr(Expr::val(1))
                    .from(Spokes::Table)
                    .cond_where(
                        Condition::all()
                            .add(
                                Expr::col((Spokes::Table, Spokes::Id))
                                    .eq(Expr::col((AuditEvents::Table, AuditEvents::SpokeId))),
                            )
                            .add(
                                Expr::col((Spokes::Table, Spokes::UserId))
                                    .eq(current_user_id_expr()),
                            ),
                    )
                    .take(),
            )),
        )
        .add(peer_owner_condition(
            AuditEvents::Table,
            AuditEvents::PeerId,
        ))
        .add(library_owner_exists_condition(
            AuditEvents::Table,
            AuditEvents::LibraryId,
        ))
}

pub fn oidc_account_binding_lookup_condition() -> Condition {
    Condition::all()
        .add(
            Expr::col((OidcAccountBindings::Table, OidcAccountBindings::OidcSource))
                .eq(current_setting(session::OIDC_SOURCE)),
        )
        .add(
            Condition::any()
                .add(
                    Expr::col((
                        OidcAccountBindings::Table,
                        OidcAccountBindings::OidcIdentityKey,
                    ))
                    .eq(current_setting(session::OIDC_IDENTITY_KEY)),
                )
                .add(
                    Expr::col((OidcAccountBindings::Table, OidcAccountBindings::OidcSubject))
                        .eq(current_setting(session::OIDC_SUBJECT)),
                ),
        )
}

fn render_condition(condition: Condition) -> String {
    let mut sql = String::new();
    PostgresQueryBuilder.prepare_expr(&condition.into(), &mut sql);
    sql
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::defs::{Libraries, SyncCursors};

    #[test]
    fn policy_ddl_quotes_the_policy_name_and_applies_the_owner_predicate() {
        let sql = owner_scoped_policy_sql(
            Libraries::Table,
            r#"libraries"owner"#,
            owner_match_condition(Libraries::Table, Libraries::OwnerUserId),
        );

        assert!(sql.contains("ENABLE ROW LEVEL SECURITY"));
        assert!(sql.contains("FORCE ROW LEVEL SECURITY"));
        assert!(sql.contains("amagi.current_user_id"));
        assert!(sql.contains(r#"CREATE POLICY "libraries""owner" ON "libraries""#));
    }

    #[test]
    fn peer_owner_predicate_renders_exists_subqueries() {
        let sql = owner_scoped_policy_sql(
            SyncCursors::Table,
            "sync_cursors_owner_isolation",
            peer_owner_condition(SyncCursors::Table, SyncCursors::PeerId),
        );

        assert!(sql.contains("\"sync_peers\""));
        assert!(sql.contains("\"owner_user_id\""));
        assert!(sql.to_ascii_lowercase().contains("exists"));
        assert!(sql.contains("\"sync_peers\".\"id\" = \"sync_cursors\".\"peer_id\""));
    }
}

#[test]
fn oidc_account_binding_lookup_policy_renders_session_contract() {
    let sql = select_policy_sql(
        OidcAccountBindings::Table,
        "oidc_account_bindings_auth_lookup",
        oidc_account_binding_lookup_condition(),
    );

    assert!(sql.contains("FOR SELECT"));
    assert!(sql.contains("amagi.auth_oidc_source"));
    assert!(sql.contains("amagi.auth_oidc_subject"));
    assert!(sql.contains("amagi.auth_oidc_identity_key"));
    assert!(sql.contains("oidc_account_bindings_auth_lookup"));
}
