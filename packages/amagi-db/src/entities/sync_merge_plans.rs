use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "sync_merge_plans")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub binding_generation: i64,
    pub owner_user_id: Uuid,
    pub binding_id: Uuid,
    pub browser_family_snapshot: String,
    pub resolved_name_snapshot: String,
    pub peer_id: Uuid,
    pub library_id: Uuid,
    pub profile_id: Uuid,
    pub direction: String,
    pub base_clock: i64,
    pub remote_clock: i64,
    pub status: String,
    pub inputs_json: Json,
    pub resolutions_json: Json,
    pub plan_json: Json,
    pub apply_result_json: Option<Json>,
    pub applied_at: Option<DateTimeWithTimeZone>,
    pub expires_at: DateTimeWithTimeZone,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
