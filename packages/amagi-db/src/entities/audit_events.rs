use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "audit_events")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub user_id: Option<Uuid>,
    pub spoke_id: Option<Uuid>,
    pub browser_family_snapshot: Option<String>,
    pub resolved_name_snapshot: Option<String>,
    pub peer_id: Option<Uuid>,
    pub library_id: Option<Uuid>,
    pub event_type: String,
    pub payload_json: Json,
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
