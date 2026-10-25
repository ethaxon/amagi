use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "sync_peers")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub spoke_id: Option<Uuid>,
    pub binding_generation: i64,
    pub transient: bool,
    pub owner_user_id: Uuid,
    pub custom_name: Option<String>,
    pub last_known_name: String,
    pub last_observed_browser_family: String,
    pub last_observed_host_profile_name: Option<String>,
    pub declared_browser: Option<String>,
    pub profile_label: Option<String>,
    pub device_label: Option<String>,
    pub notes: Option<String>,
    pub local_store_key: Option<String>,
    pub last_observed_capabilities_json: Json,
    pub last_seen_at: Option<DateTimeWithTimeZone>,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}

impl Model {
    pub fn resolved_name<'a>(&'a self, spoke: Option<&'a super::spokes::Model>) -> &'a str {
        self.custom_name
            .as_deref()
            .or_else(|| spoke.map(|s| s.display_name()))
            .unwrap_or(&self.last_known_name)
    }
}
