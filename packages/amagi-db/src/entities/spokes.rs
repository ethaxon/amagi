use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "spokes")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub user_id: Uuid,
    pub client_app: String,
    pub installation_id: Uuid,
    pub display_alias: Option<String>,
    pub browser_family: Option<String>,
    pub spoke_name: String,
    pub spoke_type: String,
    pub platform: String,
    pub trust_level: String,
    pub last_seen_at: Option<DateTimeWithTimeZone>,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

impl Model {
    pub fn display_name(&self) -> &str {
        self.display_alias.as_deref().unwrap_or(&self.spoke_name)
    }
}
