use amagi_db_migration::{
    Migrator, MigratorTraitSelf, SchemaManager,
    defs::{
        AuditEvents, BookmarkMeta, BookmarkNodes, FaviconAssets as Asset, NodeRevisions,
        PeerNodeMappings, SyncCursors, SyncMergePlans, SyncProfileTargets, SyncProfiles as Profile,
        Users, VaultRecoveryCodes as Code, VaultTotpCredentials as Totp,
        WebauthnCredentials as Credential,
    },
    sea_orm::{
        ConnectionTrait, Database, DatabaseConnection, SqlErr,
        entity::prelude::{DateTimeWithTimeZone, Json, Uuid},
    },
    sea_query::{Expr, ExprTrait, Func, Iden, Query},
};
use amagi_test_utils::postgres::start_amagi_postgres;

#[tokio::test]
async fn initial_schema_applies_rolls_back_and_reapplies_on_postgres() {
    let postgres = start_amagi_postgres().await;
    let db = Database::connect(postgres.database_url()).await.unwrap();
    let migrator = Migrator::default();
    migrator.up(&db, None).await.unwrap();
    let schema = SchemaManager::new(&db);
    for (table, index) in [
        (
            BookmarkNodes::Table.unquoted(),
            "idx_bookmark_nodes_title_fts",
        ),
        (
            BookmarkNodes::Table.unquoted(),
            "idx_bookmark_nodes_library_parent_sort_key",
        ),
        (BookmarkMeta::Table.unquoted(), "idx_bookmark_meta_text_fts"),
        (
            NodeRevisions::Table.unquoted(),
            "idx_node_revisions_library_clock_unique",
        ),
        (SyncCursors::Table.unquoted(), "idx_sync_cursors_library"),
        (
            PeerNodeMappings::Table.unquoted(),
            "idx_peer_node_mappings_server_node",
        ),
        (
            Profile::Table.unquoted(),
            "idx_sync_profiles_user_enabled_mode",
        ),
        (
            SyncProfileTargets::Table.unquoted(),
            "idx_sync_profile_targets_profile",
        ),
        (
            SyncMergePlans::Table.unquoted(),
            "idx_sync_merge_plans_owner_binding_status_updated",
        ),
        (
            SyncMergePlans::Table.unquoted(),
            "idx_sync_merge_plans_library",
        ),
        (AuditEvents::Table.unquoted(), "idx_audit_events_spoke_id"),
        (AuditEvents::Table.unquoted(), "idx_audit_events_peer_id"),
        (
            Credential::Table.unquoted(),
            "idx_webauthn_credentials_user_created_at",
        ),
        (
            Credential::Table.unquoted(),
            "idx_webauthn_credentials_user_rp_id",
        ),
        (
            Code::Table.unquoted(),
            "idx_vault_recovery_codes_user_used_at",
        ),
    ] {
        assert!(
            schema.has_index(table, index).await.unwrap(),
            "{table}.{index}"
        );
    }
    assert!(
        !schema
            .has_index(
                NodeRevisions::Table.unquoted(),
                "idx_node_revisions_library_clock",
            )
            .await
            .unwrap(),
        "duplicate idx_node_revisions_library_clock should not exist"
    );

    let has_policy = Expr::exists(
        Query::select()
            .expr(1)
            .from("pg_policy")
            .and_where(Expr::col("polrelid").eq(Expr::col(("pg_class", "oid"))))
            .take(),
    );
    let tables = db
        .query_all(
            Query::select()
                .column("relname")
                .expr_as(
                    Expr::col("relrowsecurity")
                        .and(Expr::col("relforcerowsecurity"))
                        .and(has_policy),
                    "protected",
                )
                .from("pg_class")
                .and_where(
                    Expr::col("relnamespace").eq(Func::cust("to_regnamespace").arg("public")),
                )
                .and_where(Expr::col("relkind").cast_as("text").is_in(["r", "p"]))
                .and_where(Expr::col("relname").ne("seaql_migrations")),
        )
        .await
        .unwrap();
    assert!(!tables.is_empty());
    for table in tables {
        assert!(
            table.try_get::<bool>("", "protected").unwrap(),
            "missing RLS on {}",
            table.try_get::<String>("", "relname").unwrap()
        );
    }

    migrator.down(&db, None).await.unwrap();
    let remaining = db
        .query_all(
            Query::select()
                .column("tablename")
                .from("pg_tables")
                .and_where(Expr::col("schemaname").eq("public"))
                .and_where(Expr::col("tablename").ne("seaql_migrations")),
        )
        .await
        .unwrap();
    assert!(remaining.is_empty(), "{remaining:?}");
    migrator.up(&db, None).await.unwrap();
    assert!(
        schema
            .has_table(BookmarkNodes::Table.unquoted())
            .await
            .unwrap()
    );
}

#[tokio::test]
async fn postgres_enforces_asset_credential_and_schedule_constraints() {
    let postgres = start_amagi_postgres().await;
    let db = Database::connect(postgres.database_url()).await.unwrap();
    Migrator::default().up(&db, None).await.unwrap();
    let owner = db
        .query_one(
            Query::insert()
                .into_table(Users::Table)
                .columns([Users::Status])
                .values_panic(["active".into()])
                .returning_col(Users::Id),
        )
        .await
        .unwrap()
        .unwrap()
        .try_get("", "id")
        .unwrap();
    check_favicon_constraints(&db, owner).await;
    check_credential_constraints(&db, owner).await;
    check_profile_interval(&db, owner).await;
}

async fn check_favicon_constraints(db: &DatabaseConnection, owner: Uuid) {
    let asset = |hash: &str, mime: &str, size: i32| {
        Query::insert()
            .into_table(Asset::Table)
            .columns([
                Asset::OwnerUserId,
                Asset::Sha256,
                Asset::ContentType,
                Asset::ByteSize,
                Asset::Bytes,
            ])
            .values_panic([
                owner.into(),
                hash.into(),
                mime.into(),
                size.into(),
                vec![0_u8].into(),
            ])
            .take()
    };
    let hash = "a".repeat(64);
    let inserted = db
        .query_one(asset(&hash, "image/png", 1).returning_col(Asset::Id))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        inserted
            .try_get::<Uuid>("", "id")
            .unwrap()
            .get_version_num(),
        7
    );
    let duplicate = db.execute(&asset(&hash, "image/png", 1)).await.unwrap_err();
    assert!(matches!(
        duplicate.sql_err(),
        Some(SqlErr::UniqueConstraintViolation(_))
    ));
    let valid = "b".repeat(64);
    for (hash, mime, size) in [
        (valid.as_str(), "image/png", 0),
        (&valid, "image/png", 262145),
        (&valid, "image/png", 2),
        (&valid, "image/svg+xml", 1),
        ("invalid", "image/png", 1),
    ] {
        let err = db.execute(&asset(hash, mime, size)).await.unwrap_err();
        assert!(err.to_string().contains("check constraint"), "{err}");
    }
}

async fn check_credential_constraints(db: &DatabaseConnection, owner: Uuid) {
    let old: DateTimeWithTimeZone = "2000-01-01T00:00:00Z".parse().unwrap();
    let credential = Query::insert()
        .into_table(Credential::Table)
        .columns([
            Credential::UserId,
            Credential::CredentialId,
            Credential::PublicKey,
            Credential::PasskeyJson,
            Credential::UpdatedAt,
        ])
        .values_panic([
            owner.into(),
            vec![0xab_u8, 0xcd].into(),
            vec![0xcd_u8].into(),
            Json::Object(Default::default()).into(),
            old.into(),
        ])
        .take();
    db.execute(&credential).await.unwrap();
    let duplicate = db.execute(&credential).await.unwrap_err();
    assert!(matches!(
        duplicate.sql_err(),
        Some(SqlErr::UniqueConstraintViolation(_))
    ));
    let updated = db
        .query_one(
            Query::update()
                .table(Credential::Table)
                .value(Credential::Nickname, "Test")
                .returning(Query::returning().columns([
                    Credential::UpdatedAt,
                    Credential::SignCount,
                    Credential::Transports,
                    Credential::Aaguid,
                ])),
        )
        .await
        .unwrap()
        .unwrap();
    assert!(
        updated
            .try_get::<DateTimeWithTimeZone>("", "updated_at")
            .unwrap()
            > old
    );
    assert_eq!(updated.try_get::<i64>("", "sign_count").unwrap(), 0);
    assert!(
        updated
            .try_get::<Vec<String>>("", "transports")
            .unwrap()
            .is_empty()
    );
    assert_eq!(updated.try_get::<Option<Uuid>>("", "aaguid").unwrap(), None);

    db.execute(
        Query::insert()
            .into_table(Totp::Table)
            .columns([Totp::UserId, Totp::SecretBytes, Totp::UpdatedAt])
            .values_panic([owner.into(), vec![0_u8, 17, 34, 51, 68].into(), old.into()]),
    )
    .await
    .unwrap();
    db.execute(
        Query::insert()
            .into_table(Code::Table)
            .columns([Code::UserId, Code::CodeSalt, Code::CodeHash])
            .values_panic([
                owner.into(),
                vec![0xaa_u8, 0xbb].into(),
                vec![0xcc_u8, 0xdd].into(),
            ]),
    )
    .await
    .unwrap();
    let updated = db
        .query_one(
            Query::update()
                .table(Totp::Table)
                .value(Totp::FailedAttempts, 1)
                .returning(Query::returning().columns([
                    Totp::UpdatedAt,
                    Totp::Digits,
                    Totp::PeriodSeconds,
                    Totp::Algorithm,
                ])),
        )
        .await
        .unwrap()
        .unwrap();
    assert!(
        updated
            .try_get::<DateTimeWithTimeZone>("", "updated_at")
            .unwrap()
            > old
    );
    assert_eq!(updated.try_get::<i16>("", "digits").unwrap(), 6);
    assert_eq!(updated.try_get::<i16>("", "period_seconds").unwrap(), 30);
    assert_eq!(updated.try_get::<String>("", "algorithm").unwrap(), "SHA1");
}

async fn check_profile_interval(db: &DatabaseConnection, owner: Uuid) {
    let row = db
        .query_one(
            Query::insert()
                .into_table(Profile::Table)
                .columns([
                    Profile::UserId,
                    Profile::Name,
                    Profile::Mode,
                    Profile::DefaultDirection,
                    Profile::ConflictPolicy,
                ])
                .values_panic([
                    owner.into(),
                    "Existing manual".into(),
                    "manual".into(),
                    "bidirectional".into(),
                    "manual".into(),
                ])
                .returning_col(Profile::ScheduleIntervalMinutes),
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        row.try_get::<Option<i32>>("", "schedule_interval_minutes")
            .unwrap(),
        None
    );
    for (value, accepted) in [(4, false), (5, true), (1440, true), (1441, false)] {
        let result = db
            .execute(
                Query::update()
                    .table(Profile::Table)
                    .value(Profile::ScheduleIntervalMinutes, value)
                    .and_where(Expr::col(Profile::UserId).eq(owner)),
            )
            .await;
        if accepted {
            assert_eq!(result.unwrap().rows_affected(), 1);
        } else {
            assert!(
                result
                    .unwrap_err()
                    .to_string()
                    .contains("ck_sync_profiles_schedule_interval")
            );
        }
    }
}
