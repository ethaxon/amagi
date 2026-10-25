use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "sync_peer_bindings")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub owner_user_id: Uuid,
    pub peer_id: Uuid,
    pub library_id: Uuid,
    pub profile_id: Option<Uuid>,
    pub remote_subtree_root_id: Uuid,
    pub local_anchor_external_id: String,
    pub local_anchor_kind: String,
    pub local_anchor_title: String,
    pub direction: String,
    pub enabled: bool,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
