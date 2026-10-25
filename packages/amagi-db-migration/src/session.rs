use sea_orm_migration::sea_query::{Expr, ExprTrait, Func};

pub const CURRENT_USER_ID: &str = "amagi.current_user_id";
pub const OIDC_SOURCE: &str = "amagi.auth_oidc_source";
pub const OIDC_SUBJECT: &str = "amagi.auth_oidc_subject";
pub const OIDC_IDENTITY_KEY: &str = "amagi.auth_oidc_identity_key";

/// PostgreSQL can leave a transaction-local setting empty after commit.
pub fn current_setting(key: &'static str) -> Expr {
    let setting = Func::cust("current_setting").args([Expr::val(key), Expr::val(true)]);
    Func::cust("NULLIF")
        .args([setting.into(), Expr::val("")])
        .into()
}

pub fn current_user_id_expr() -> Expr {
    current_setting(CURRENT_USER_ID).cast_as("uuid")
}
