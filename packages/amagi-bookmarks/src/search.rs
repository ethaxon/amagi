use std::{collections::HashSet, sync::LazyLock};

use amagi_db::entities::bookmark_nodes;
use sea_orm::{
    ConnectionTrait, DatabaseTransaction, DbBackend, FromQueryResult, QueryResult, Statement,
};
use uuid::Uuid;

use crate::{
    BookmarkError, BookmarkMetaView, BookmarkResult, BookmarkSearchHit, BookmarkSearchQuery,
    BookmarkSearchResponse, BookmarkService, LookupNodesByUrlQuery, LookupNodesByUrlResponse,
    normalize_bookmark_url, repository::node_view, service::finish_read_txn,
};

impl BookmarkService {
    pub async fn search(
        &self,
        owner_user_id: Uuid,
        query: &BookmarkSearchQuery,
    ) -> BookmarkResult<BookmarkSearchResponse> {
        let include_vault = query.include_vault.unwrap_or_default();
        let library_id = parse_library_id(query.library_id.as_deref())?;
        let offset = query
            .cursor
            .as_deref()
            .map(parse_cursor)
            .transpose()?
            .unwrap_or(0);
        let limit = query.limit.unwrap_or(50).clamp(1, 200);
        let terms: Vec<_> = query
            .q
            .as_deref()
            .unwrap_or_default()
            .split_whitespace()
            .map(str::to_owned)
            .collect();
        let tags = normalize_tags(query.tags.as_deref().unwrap_or_default().split(','));
        let has_filters = !terms.is_empty() || !tags.is_empty() || query.starred.is_some();
        if !has_filters && !include_vault {
            return Ok(BookmarkSearchResponse::default());
        }

        let txn = self.begin_owner_txn(owner_user_id).await?;
        let filter_by_tags = !tags.is_empty();
        let mut values: Vec<sea_orm::Value> = vec![
            owner_user_id.into(),
            library_id.into(),
            include_vault.into(),
            self.vault_context().map(|id| id.to_string()).into(),
            terms.into(),
            query.starred.into(),
            limit.into(),
            offset.into(),
            has_filters.into(),
        ];
        if filter_by_tags {
            values.push(tags.into());
        }
        let result = search_page(&txn, filter_by_tags, values, offset).await;
        finish_read_txn(txn, result).await
    }

    pub async fn lookup_by_url(
        &self,
        owner_user_id: Uuid,
        query: &LookupNodesByUrlQuery,
    ) -> BookmarkResult<LookupNodesByUrlResponse> {
        let normalized_url = normalize_bookmark_url(query.url.as_deref().unwrap_or_default());
        if normalized_url.is_empty() || normalized_url.contains('\0') {
            return Err(BookmarkError::InvalidUrl);
        }
        let library_id = parse_library_id(query.library_id.as_deref())?;
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = txn
            .query_all_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                LOOKUP_BY_URL.as_str(),
                [
                    owner_user_id.into(),
                    library_id.into(),
                    query.include_vault.unwrap_or_default().into(),
                    self.vault_context().map(|id| id.to_string()).into(),
                    normalized_url.clone().into(),
                ],
            ))
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "look up bookmarks by URL",
            })
            .and_then(|rows| {
                let matches = rows
                    .iter()
                    .filter_map(|row| decode_match(row).transpose())
                    .collect::<BookmarkResult<_>>()?;
                Ok(LookupNodesByUrlResponse {
                    normalized_url,
                    matches,
                })
            });
        finish_read_txn(txn, result).await
    }
}

fn parse_library_id(value: Option<&str>) -> BookmarkResult<Option<Uuid>> {
    value
        .map(|value| Uuid::parse_str(value).map_err(|_| BookmarkError::LibraryIdInvalid))
        .transpose()
}

pub(crate) fn normalize_tags<'a>(tags: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    let mut seen = HashSet::new();
    tags.into_iter()
        .map(|tag| tag.trim().to_lowercase())
        .filter(|tag| !tag.is_empty() && seen.insert(tag.clone()))
        .collect()
}

fn parse_cursor(value: &str) -> BookmarkResult<i64> {
    if !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(BookmarkError::InvalidSearchCursor);
    }
    value
        .parse()
        .map_err(|_| BookmarkError::InvalidSearchCursor)
}

async fn search_page(
    txn: &DatabaseTransaction,
    filter_by_tags: bool,
    values: Vec<sea_orm::Value>,
    offset: i64,
) -> BookmarkResult<BookmarkSearchResponse> {
    let sql = if filter_by_tags {
        SEARCH_PAGE_WITH_TAGS.as_str()
    } else {
        SEARCH_PAGE.as_str()
    };
    let rows = txn
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            sql,
            values,
        ))
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "search bookmarks",
        })?;
    let mut response = BookmarkSearchResponse::default();
    for row in rows {
        response.items.extend(decode_match(&row)?);
        response.total_count =
            row.try_get("", "total_count")
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "decode bookmark search result count",
                })?;
    }
    let next_offset = offset.saturating_add(response.items.len() as i64);
    response.next_cursor = (next_offset < response.total_count).then(|| next_offset.to_string());
    Ok(response)
}

fn decode_match(row: &QueryResult) -> BookmarkResult<Option<BookmarkSearchHit>> {
    let decode_error = |_| BookmarkError::DatabaseQuery {
        action: "decode bookmark match",
    };
    if row
        .try_get::<bool>("", "vault_locked")
        .map_err(decode_error)?
    {
        return Err(BookmarkError::VaultUnlockRequired);
    }
    if row
        .try_get::<Option<Uuid>>("", "id")
        .map_err(decode_error)?
        .is_none()
    {
        return Ok(None);
    }
    let node = bookmark_nodes::Model::from_query_result(row, "").map_err(decode_error)?;
    let reading_state: Option<String> = row.try_get("", "reading_state").map_err(decode_error)?;
    let meta = BookmarkMetaView {
        description: row.try_get("", "description").map_err(decode_error)?,
        tags: row.try_get("", "tags").map_err(decode_error)?,
        starred: row.try_get("", "starred").map_err(decode_error)?,
        reading_state: reading_state
            .as_deref()
            .and_then(|state| state.parse().ok()),
        page_title: row.try_get("", "page_title").map_err(decode_error)?,
        canonical_url: row.try_get("", "canonical_url").map_err(decode_error)?,
        favicon_asset_id: row
            .try_get::<Option<Uuid>>("", "favicon_asset_id")
            .map_err(decode_error)?
            .map(|id| id.to_string()),
    };
    Ok(Some(BookmarkSearchHit {
        node: node_view(node, meta),
        library_kind: match row
            .try_get::<String>("", "library_kind")
            .map_err(decode_error)?
            .as_str()
        {
            "vault" => crate::LibraryKind::Vault,
            "normal" => crate::LibraryKind::Normal,
            _ => {
                return Err(BookmarkError::DatabaseQuery {
                    action: "decode library kind",
                });
            }
        },
        library_name: row.try_get("", "library_name").map_err(decode_error)?,
        path: row.try_get("", "path").map_err(decode_error)?,
    }))
}

const VISIBLE_LIBRARIES_SQL: &str = "
WITH RECURSIVE vault_access AS MATERIALIZED (
    SELECT l.id, EXISTS (
        SELECT FROM vault_unlock_sessions s
        WHERE s.user_id = $1 AND s.library_id = l.id AND s.auth_context_json->>'vaultContext' = $4::text
          AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
    ) AS unlocked
    FROM libraries l
    WHERE $3::boolean AND l.owner_user_id = $1 AND l.kind = 'vault'
      AND ($2::uuid IS NULL OR l.id = $2)
),
vault_guard AS (
    SELECT count(*) > 0 AND NOT coalesce(bool_or(unlocked), false) AS vault_locked
    FROM vault_access
),
owned_libraries AS (
    SELECT id, name, kind FROM libraries
    WHERE owner_user_id = $1 AND ($2::uuid IS NULL OR id = $2)
      AND (kind = 'normal' OR id IN (SELECT id FROM vault_access WHERE unlocked))
),";

// Start from live roots so a deleted folder blocks every descendant. Count and page share
// one statement snapshot, including when the offset falls past the last matching row.
// Separate FTS predicates and direct `@>` array containment let PostgreSQL use the GIN indexes
// alongside substring matching. All write paths normalize tags via `normalize_tags`.
fn build_search_page_sql(filter_by_tags: bool) -> String {
    let meta_join = if filter_by_tags {
        "JOIN bookmark_meta m ON m.node_id = n.id"
    } else {
        "LEFT JOIN bookmark_meta m ON m.node_id = n.id"
    };
    let tag_filter = if filter_by_tags {
        "      AND m.tags @> $10::text[]\n"
    } else {
        ""
    };
    [
        VISIBLE_LIBRARIES_SQL,
        "
folders AS (
    SELECT n.id, n.library_id, ARRAY[l.name] AS path
    FROM owned_libraries l
    JOIN bookmark_nodes n ON n.library_id = l.id
    WHERE $9::boolean AND n.parent_id IS NULL AND n.node_type = 'folder' AND NOT n.is_deleted
    UNION ALL
    SELECT n.id, n.library_id, array_append(f.path, n.title)
    FROM folders f
    JOIN bookmark_nodes n ON n.library_id = f.library_id AND n.parent_id = f.id
    WHERE n.node_type = 'folder' AND NOT n.is_deleted
),
terms AS MATERIALIZED (
    SELECT lower(term) AS needle, plainto_tsquery('simple', term) AS tsquery, ordinal
    FROM unnest($5::text[]) WITH ORDINALITY AS input(term, ordinal)
),
title_hits AS (
    SELECT n.id, array_agg(t.ordinal) AS terms
    FROM terms t
    JOIN bookmark_nodes n ON to_tsvector('simple', coalesce(n.title, '')) @@ t.tsquery
    JOIN owned_libraries l ON l.id = n.library_id
    WHERE NOT n.is_deleted
    GROUP BY n.id
),
metadata_hits AS (
    SELECT m.node_id, array_agg(t.ordinal) AS terms
    FROM terms t
    JOIN bookmark_meta m ON to_tsvector('simple', coalesce(m.description, '') || ' ' ||
                                                 coalesce(m.page_title, '')) @@ t.tsquery
    JOIN bookmark_nodes n ON n.id = m.node_id
    JOIN owned_libraries l ON l.id = n.library_id
    WHERE NOT n.is_deleted
    GROUP BY m.node_id
),
matched AS (
    SELECT n.*, l.name AS library_name, l.kind AS library_kind, f.path,
           m.description, m.reading_state, m.page_title, m.canonical_url, m.favicon_asset_id,
           coalesce(m.tags, '{}') AS tags,
           coalesce(m.starred, false) AS starred, hits.rank
    FROM folders f
    JOIN bookmark_nodes n ON n.library_id = f.library_id AND n.parent_id = f.id
    JOIN owned_libraries l ON l.id = f.library_id
    ",
        meta_join,
        "
    LEFT JOIN title_hits th ON th.id = n.id
    LEFT JOIN metadata_hits mh ON mh.node_id = n.id
    CROSS JOIN LATERAL (
        SELECT coalesce(max(hit.rank), 0) AS rank,
               coalesce(bool_and(hit.rank > 0), true) AS matches_all
        FROM terms t
        CROSS JOIN LATERAL (
            SELECT CASE
                WHEN t.ordinal = ANY(th.terms)
                     OR strpos(lower(n.title), t.needle) > 0 THEN 5
                WHEN EXISTS (SELECT FROM unnest(m.tags) AS tag
                             WHERE strpos(lower(tag), t.needle) > 0) THEN 4
                WHEN EXISTS (SELECT FROM unnest(f.path) AS segment
                             WHERE strpos(lower(segment), t.needle) > 0) THEN 3
                WHEN t.ordinal = ANY(mh.terms)
                     OR strpos(lower(coalesce(m.description, '')), t.needle) > 0
                     OR strpos(lower(coalesce(m.page_title, '')), t.needle) > 0 THEN 2
                WHEN strpos(lower(coalesce(n.url, '')), t.needle) > 0 THEN 1
                ELSE 0
            END AS rank
        ) hit
    ) hits
    WHERE NOT n.is_deleted AND n.node_type IN ('folder', 'bookmark')
      AND ($6::boolean IS NULL OR coalesce(m.starred, false) = $6)
",
        tag_filter,
        "      AND hits.matches_all
),
page AS (
    SELECT * FROM matched ORDER BY rank DESC, updated_at DESC, id DESC LIMIT $7 OFFSET $8
)
SELECT page.*, totals.total_count, vault_guard.vault_locked
FROM (SELECT count(*) AS total_count FROM matched) totals
CROSS JOIN vault_guard LEFT JOIN page ON true
ORDER BY page.rank DESC, page.updated_at DESC, page.id DESC",
    ]
    .concat()
}

static SEARCH_PAGE: LazyLock<String> = LazyLock::new(|| build_search_page_sql(false));
static SEARCH_PAGE_WITH_TAGS: LazyLock<String> = LazyLock::new(|| build_search_page_sql(true));

// Use the (library_id, url_normalized) index to find candidates before walking
// their live ancestor folders. Only paths that reach a root are visible.
static LOOKUP_BY_URL: LazyLock<String> = LazyLock::new(|| {
    [
        VISIBLE_LIBRARIES_SQL,
        "
candidates AS (
    SELECT n.*, l.name AS library_name, l.kind AS library_kind
    FROM owned_libraries l
    JOIN bookmark_nodes n ON n.library_id = l.id
    WHERE n.url_normalized = $5 AND n.node_type = 'bookmark' AND NOT n.is_deleted
),
ancestors AS (
    SELECT c.id AS node_id, c.library_id, f.id AS folder_id, f.parent_id,
           ARRAY[CASE WHEN f.parent_id IS NULL THEN c.library_name ELSE f.title END] AS path
    FROM candidates c
    JOIN bookmark_nodes f ON f.id = c.parent_id AND f.library_id = c.library_id
    WHERE f.node_type = 'folder' AND NOT f.is_deleted
    UNION ALL
    SELECT a.node_id, a.library_id, f.id, f.parent_id,
           array_prepend(CASE WHEN f.parent_id IS NULL THEN l.name ELSE f.title END, a.path)
    FROM ancestors a
    JOIN bookmark_nodes f ON f.id = a.parent_id AND f.library_id = a.library_id
    JOIN owned_libraries l ON l.id = a.library_id
    WHERE f.node_type = 'folder' AND NOT f.is_deleted
) CYCLE folder_id SET is_cycle USING visited,
matches AS (
    SELECT c.*, a.path, m.description, m.reading_state, m.page_title, m.canonical_url, m.favicon_asset_id,
           coalesce(m.tags, '{}') AS tags, coalesce(m.starred, false) AS starred
    FROM candidates c
    JOIN ancestors a ON a.node_id = c.id AND a.parent_id IS NULL AND NOT a.is_cycle
    LEFT JOIN bookmark_meta m ON m.node_id = c.id
)
SELECT matches.*, vault_guard.vault_locked
FROM vault_guard LEFT JOIN matches ON true
ORDER BY matches.updated_at DESC, matches.id DESC",
    ]
    .concat()
});

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tags_normalize_in_first_seen_order() {
        assert_eq!(
            normalize_tags([" Rust ", "", "研究", " RUST", "ÉTUDE"]),
            ["rust", "研究", "étude"]
        );
    }

    #[test]
    fn cursor_accepts_only_representable_non_negative_offsets() {
        assert_eq!(parse_cursor("0005").unwrap(), 5);
        for invalid in ["", "-0", "-1", "+1", " 1", "1.0", "9223372036854775808"] {
            assert_eq!(
                parse_cursor(invalid).unwrap_err().code(),
                "invalid_search_cursor"
            );
        }
    }
}
