use sea_orm_migration::{
    prelude::*,
    schema::*,
    sea_query::{
        ColumnDef, ColumnType, Expr, IndexOrder, IndexType, IntoIden, PostgresQueryBuilder,
        QuotedBuilder,
    },
};

pub(crate) fn pg_identifier(iden: impl IntoIden) -> String {
    let mut sql = String::new();
    PostgresQueryBuilder.prepare_iden(&iden.into_iden(), &mut sql);
    sql
}

pub fn pk_uuid_v7<T: IntoIden>(name: T) -> ColumnDef {
    uuid(name)
        .default(Func::cust("uuidv7"))
        .primary_key()
        .take()
}

pub fn shared_pk_uuid<T: IntoIden>(name: T) -> ColumnDef {
    pk_uuid(name)
}

pub fn timestamptz<T: IntoIden>(col: T) -> ColumnDef {
    timestamp_with_time_zone(col)
        .default(Expr::current_timestamp())
        .take()
}

pub fn timestamptz_null<T: IntoIden>(col: T) -> ColumnDef {
    timestamp_with_time_zone_null(col)
}

pub fn boolean_default_false<T: IntoIden>(col: T) -> ColumnDef {
    boolean(col).default(false).take()
}

pub fn boolean_default_true<T: IntoIden>(col: T) -> ColumnDef {
    boolean(col).default(true).take()
}

pub fn jsonb<T: IntoIden>(col: T) -> ColumnDef {
    json_binary(col)
}

pub fn jsonb_default_object<T: IntoIden>(col: T) -> ColumnDef {
    json_binary(col)
        .default(Expr::val("{}").cast_as("jsonb"))
        .take()
}

pub fn jsonb_default_array<T: IntoIden>(col: T) -> ColumnDef {
    json_binary(col)
        .default(Expr::val("[]").cast_as("jsonb"))
        .take()
}

pub fn text_array_default_empty<T: IntoIden>(col: T) -> ColumnDef {
    array(col, ColumnType::Text)
        .default(Expr::val("{}").cast_as("text[]"))
        .take()
}

pub fn index<T: IntoIden, C: IntoIden + Copy>(
    name: &str,
    table: T,
    columns: &[C],
) -> IndexCreateStatement {
    let mut statement = Index::create();
    statement.name(name).table(table).if_not_exists();
    for column in columns {
        statement.col(*column);
    }
    statement.to_owned()
}

pub fn unique_index<T: IntoIden, C: IntoIden + Copy>(
    name: &str,
    table: T,
    columns: &[C],
) -> IndexCreateStatement {
    let mut statement = index(name, table, columns);
    statement.unique();
    statement
}

pub fn gin_index<T: IntoIden, C: IntoIden + Copy>(
    name: &str,
    table: T,
    columns: &[C],
) -> IndexCreateStatement {
    let mut statement = index(name, table, columns);
    statement.index_type(IndexType::Custom("gin".into_iden()));
    statement
}

pub fn desc_index<T: IntoIden, C: IntoIden + Copy>(
    name: &str,
    table: T,
    first_col: C,
    desc_col: C,
) -> IndexCreateStatement {
    Index::create()
        .name(name)
        .table(table)
        .if_not_exists()
        .col(first_col)
        .col((Expr::col(desc_col), IndexOrder::Desc))
        .to_owned()
}
