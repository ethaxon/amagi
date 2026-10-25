use sea_orm::{
    QueryFilter, Select,
    entity::prelude::*,
    sea_query::{Expr, ExprTrait, Func},
};

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "vault_unlock_sessions")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub user_id: Uuid,
    pub library_id: Uuid,
    pub auth_context_json: Json,
    pub acr: Option<String>,
    pub amr: Vec<String>,
    pub expires_at: DateTimeWithTimeZone,
    pub created_at: DateTimeWithTimeZone,
    pub revoked_at: Option<DateTimeWithTimeZone>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

pub fn active_for_user(user_id: Uuid) -> Select<Entity> {
    Entity::find()
        .filter(Column::UserId.eq(user_id))
        .filter(Column::RevokedAt.is_null())
        .filter(Expr::col((Entity, Column::ExpiresAt)).gt(Func::cust("statement_timestamp")))
}

impl Model {
    pub fn auth_method(&self) -> Option<&str> {
        self.auth_context_json
            .get("authMethod")
            .and_then(Json::as_str)
    }
}
