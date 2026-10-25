use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "bookmark_nodes")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub library_id: Uuid,
    pub node_type: String,
    pub parent_id: Option<Uuid>,
    pub sort_key: String,
    pub title: String,
    pub url: Option<String>,
    pub url_normalized: Option<String>,
    pub content_hash: Option<String>,
    pub is_deleted: bool,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(has_one = "super::bookmark_meta::Entity")]
    BookmarkMeta,
}

impl Related<super::bookmark_meta::Entity> for Entity {
    fn to() -> RelationDef {
        Relation::BookmarkMeta.def()
    }
}

impl ActiveModelBehavior for ActiveModel {}
