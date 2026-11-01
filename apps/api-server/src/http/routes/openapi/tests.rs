use super::*;
use std::sync::LazyLock;

static SPEC: LazyLock<Value> = LazyLock::new(generate_openapi_json);

#[test]
fn protected_operations_declare_bearer_auth_source_and_a_common_error() {
    let paths = SPEC["paths"].as_object().unwrap();
    for (path, item) in paths {
        for (method, operation) in item.as_object().unwrap() {
            if path.starts_with("/api/v1/auth/token-set/")
                || path == "/api/v1/client/meta"
                || !matches!(method.as_str(), "get" | "post" | "put" | "patch" | "delete")
            {
                continue;
            }
            assert_eq!(
                operation["security"],
                json!([{ "bearerAuth": [] }]),
                "{method} {path}"
            );
            let header = operation["parameters"]
                .as_array()
                .unwrap()
                .iter()
                .find(|p| p["in"] == "header" && p["name"] == SOURCE_HEADER)
                .unwrap_or_else(|| panic!("missing source header on {method} {path}"));
            let explicit_source = path.starts_with("/api/v1/auth/webauthn/")
                || path.starts_with("/api/v1/auth/totp")
                || path.starts_with("/api/v1/vault/");
            assert_eq!(header["required"], explicit_source, "{method} {path}");
            assert_default_error_response(operation);
            for parameter in path
                .split('/')
                .filter_map(|part| part.strip_prefix('{')?.strip_suffix('}'))
            {
                assert_required_path_parameter(operation, parameter);
            }
        }
    }
}

#[test]
fn openapi_documents_sync_reconciliation_operations_and_apply_errors() {
    let spec: &Value = &SPEC;
    for (method, path) in [
        ("get", "bindings"),
        ("put", "bindings"),
        ("delete", "bindings/{bindingId}"),
        ("post", "preview"),
        ("get", "plans/{planId}"),
        ("post", "plans/{planId}/resolve"),
        ("post", "plans/{planId}/apply"),
        ("post", "plans/{planId}/ack"),
    ] {
        let operation = &spec["paths"][format!("/api/v1/sync/{path}")][method];
        assert!(
            operation["responses"]["200"]["content"]["application/json"]["schema"].is_object(),
            "{method} {path}"
        );
    }
    assert!(spec["paths"].get("/api/v1/sync/apply").is_none());
    let bindings = &spec["paths"]["/api/v1/sync/bindings"]["get"];
    assert!(
        bindings["parameters"]
            .as_array()
            .unwrap()
            .iter()
            .any(|parameter| { parameter["name"] == "peerId" && parameter["in"] == "query" })
    );
    let preview = &spec["paths"]["/api/v1/sync/preview"]["post"];
    let request = resolve_property_schema(
        spec,
        &preview["requestBody"]["content"]["application/json"]["schema"],
    );
    assert!(request["properties"]["directionOverride"].is_object());
    assert!(request["properties"]["localNodes"].is_object());
    let response = resolve_property_schema(
        spec,
        &preview["responses"]["200"]["content"]["application/json"]["schema"],
    );
    assert!(response["properties"]["wrapperRootSuggestion"].is_object());
    assert!(response["properties"]["items"].is_object());
    let resolve = &spec["paths"]["/api/v1/sync/plans/{planId}/resolve"]["post"];
    let request = resolve_property_schema(
        spec,
        &resolve["requestBody"]["content"]["application/json"]["schema"],
    );
    assert_eq!(request["properties"]["clearResolutions"]["type"], "boolean");
    assert_eq!(request["properties"]["resetItemIds"]["type"], "array");
    assert!(request["required"].as_array().is_none_or(|required| {
        !required.contains(&json!("clearResolutions")) && !required.contains(&json!("resetItemIds"))
    }));
    let apply = &spec["paths"]["/api/v1/sync/plans/{planId}/apply"]["post"];
    for code in [
        "plan_has_unresolved_conflicts",
        "plan_stale",
        "plan_expired",
    ] {
        assert!(
            apply["responses"]["409"]["description"]
                .as_str()
                .unwrap()
                .contains(code)
        );
    }
    assert!(
        apply["responses"]["400"]["description"]
            .as_str()
            .unwrap()
            .contains("confirmation_required")
    );
}

#[test]
fn openapi_documents_scheduled_profiles_simulation_and_executable_resolutions() {
    let spec: &Value = &SPEC;
    let paths = &spec["paths"];
    let create = &paths["/api/v1/sync-profiles"]["post"];
    let update = &paths["/api/v1/sync-profiles/{profileId}"]["patch"];
    let simulate = &paths["/api/v1/sync-profiles/{profileId}/simulate"]["post"];
    let resolve = &paths["/api/v1/conflicts/{conflictId}/resolve"]["post"];

    for (operation, status, code) in [
        (create, "400", "invalid_schedule_interval"),
        (update, "400", "invalid_profile_mode"),
        (update, "409", "last_enabled_manual_profile"),
        (simulate, "404", "profile_not_found"),
        (simulate, "404", "library_not_found"),
        (simulate, "404", "peer_not_found"),
        (resolve, "409", "conflict_already_resolved"),
    ] {
        assert!(
            operation["responses"][status]["description"]
                .as_str()
                .unwrap()
                .contains(code)
        );
    }

    let request = |operation: &Value| {
        resolve_property_schema(
            spec,
            &operation["requestBody"]["content"]["application/json"]["schema"],
        )
        .clone()
    };
    let response = |operation: &Value, status: &str| {
        resolve_property_schema(
            spec,
            &operation["responses"][status]["content"]["application/json"]["schema"],
        )
        .clone()
    };
    for (operation, status) in [(create, "201"), (update, "200")] {
        let body = request(operation);
        assert!(body["properties"]["mode"].is_object());
        assert!(body["properties"]["scheduleIntervalMinutes"].is_object());
        assert!(response(operation, status)["properties"]["scheduleIntervalMinutes"].is_object());
    }
    let session = response(&paths["/api/v1/sync/session/start"]["post"], "200");
    let selected = resolve_property_schema(spec, &session["properties"]["selectedProfile"]);
    assert!(selected["properties"]["scheduleIntervalMinutes"].is_object());

    let body = request(simulate);
    assert_eq!(body["required"], json!(["libraryId"]));
    assert!(body["properties"]["peerId"].is_object());
    let result = response(simulate, "200");
    let properties = &result["properties"];
    for field in [
        "profileId",
        "profileName",
        "defaultDirection",
        "libraryId",
        "libraryName",
        "libraryKind",
        "libraryProjection",
        "vaultExcluded",
        "targetMatch",
        "summary",
        "nodes",
    ] {
        assert!(properties[field].is_object(), "{field}");
    }
    let summary = resolve_property_schema(spec, &properties["summary"]);
    for field in [
        "totalNodes",
        "includedCount",
        "readonlyCount",
        "excludedCount",
    ] {
        assert!(summary["properties"][field].is_object(), "{field}");
    }
    let node = resolve_property_schema(spec, &properties["nodes"]["items"]);
    for field in [
        "nodeId",
        "parentId",
        "nodeType",
        "title",
        "url",
        "path",
        "tags",
        "projection",
        "matchedRuleId",
        "matchedBy",
    ] {
        assert!(node["properties"][field].is_object(), "{field}");
    }
    let matcher = resolve_property_schema(spec, &node["properties"]["matchedBy"]);
    assert_eq!(
        matcher["enum"],
        json!([
            "default",
            "vault_excluded",
            "library_kind",
            "folder_id",
            "folder_path",
            "tag"
        ])
    );

    let body = request(resolve);
    assert_eq!(body["properties"]["execute"]["default"], false);
    assert_eq!(body["required"], json!(["resolution"]));
    let resolved = response(resolve, "200");
    assert!(resolved["properties"].get("executedAction").is_some());
}

#[test]
fn openapi_documents_library_lifecycle_batch_restore_and_duplicate_contracts() {
    let spec: &Value = &SPEC;
    let paths = &spec["paths"];
    for (path, method, request_fields, response_fields, errors) in [
        (
            "/api/v1/libraries/{libraryId}",
            "patch",
            &["name"][..],
            &[
                "id",
                "kind",
                "name",
                "currentRevisionClock",
                "createdAt",
                "updatedAt",
            ][..],
            &[
                ("400", "invalid_request"),
                ("403", "vault_unlock_required"),
                ("404", "library_not_found"),
            ][..],
        ),
        (
            "/api/v1/libraries/{libraryId}",
            "delete",
            &[],
            &["deleted", "id"],
            &[
                ("403", "vault_unlock_required"),
                ("404", "library_not_found"),
                ("409", "last_normal_library"),
            ],
        ),
        (
            "/api/v1/sync-profiles/{profileId}",
            "delete",
            &[],
            &["deleted", "id"],
            &[
                ("404", "profile_not_found"),
                ("409", "last_enabled_manual_profile"),
            ],
        ),
        (
            "/api/v1/nodes/{nodeId}/restore",
            "post",
            &["recursive"],
            &["id", "isDeleted", "meta"],
            &[
                ("400", "invalid_parent"),
                ("403", "vault_unlock_required"),
                ("404", "node_not_found"),
            ],
        ),
        (
            "/api/v1/nodes/batch",
            "post",
            &["libraryId", "nodeIds", "action"],
            &["libraryId", "action", "affectedCount", "nodes"],
            &[
                ("400", "invalid_request"),
                ("400", "invalid_parent"),
                ("400", "root_node_immutable"),
                ("400", "invalid_node_type"),
                ("400", "non_empty_folder_requires_recursive"),
                ("403", "vault_unlock_required"),
                ("404", "node_not_found"),
            ],
        ),
        (
            "/api/v1/libraries/{libraryId}/duplicates",
            "get",
            &[],
            &["libraryId", "totalGroups", "totalDuplicateNodes", "groups"],
            &[
                ("403", "vault_unlock_required"),
                ("404", "library_not_found"),
            ],
        ),
        (
            "/api/v1/libraries/{libraryId}/duplicates/merge",
            "post",
            &["keepNodeId", "removeNodeIds", "mergeMeta"],
            &["keepNode", "removedNodeIds"],
            &[
                ("400", "invalid_request"),
                ("403", "vault_unlock_required"),
                ("404", "node_not_found"),
            ],
        ),
    ] {
        let operation = &paths[path][method];

        let request = resolve_property_schema(
            spec,
            &operation["requestBody"]["content"]["application/json"]["schema"],
        );
        for field in request_fields {
            assert!(
                request["properties"][field].is_object(),
                "{method} {path} request {field}"
            );
        }
        let response = resolve_property_schema(
            spec,
            &operation["responses"]["200"]["content"]["application/json"]["schema"],
        );
        for field in response_fields {
            assert!(
                response["properties"][field].is_object(),
                "{method} {path} response {field}"
            );
        }
        for (status, code) in errors {
            assert!(
                operation["responses"][status]["description"]
                    .as_str()
                    .unwrap()
                    .contains(code),
                "{method} {path} {status} {code}",
            );
        }
    }
    let restore = &paths["/api/v1/nodes/{nodeId}/restore"]["post"]["requestBody"];
    assert_eq!(restore["required"], false);
    let restore_schema =
        resolve_property_schema(spec, &restore["content"]["application/json"]["schema"]);
    assert_eq!(restore_schema["properties"]["recursive"]["default"], false);

    let batch_request = resolve_property_schema(
        spec,
        &paths["/api/v1/nodes/batch"]["post"]["requestBody"]["content"]["application/json"]["schema"],
    );
    let action = resolve_property_schema(spec, &batch_request["properties"]["action"]);
    let actions = action["oneOf"].as_array().unwrap();
    assert_eq!(actions.len(), 6);
    for (kind, field) in [
        ("move", "parentId"),
        ("delete", "recursive"),
        ("restore", "recursive"),
        ("add_tags", "tags"),
        ("remove_tags", "tags"),
        ("set_starred", "starred"),
    ] {
        let variant = actions
            .iter()
            .find(|variant| variant["properties"]["type"]["const"] == kind)
            .unwrap();
        assert!(variant["properties"][field].is_object(), "{kind}.{field}");
    }

    let list = &paths["/api/v1/libraries/{libraryId}/duplicates"]["get"];
    let duplicate_list = resolve_property_schema(
        spec,
        &list["responses"]["200"]["content"]["application/json"]["schema"],
    );
    let group = resolve_property_schema(spec, &duplicate_list["properties"]["groups"]["items"]);
    assert!(group["properties"]["suggestedKeepNodeId"].is_object());
    assert!(group["properties"]["normalizedUrl"].is_object());
    let item = resolve_property_schema(spec, &group["properties"]["items"]["items"]);
    assert!(item["properties"]["node"].is_object());
    assert_eq!(item["properties"]["path"]["items"]["type"], "string");
}

#[test]
fn openapi_requires_step_up_header_for_passkey_deletion() {
    let spec: &Value = &SPEC;
    let delete = &spec["paths"]["/api/v1/auth/webauthn/credentials/{credentialId}"]["delete"];
    let header = delete["parameters"]
        .as_array()
        .unwrap()
        .iter()
        .find(|parameter| parameter["name"] == STEP_UP_HEADER)
        .unwrap();
    assert_eq!(header["in"], "header");
    assert_eq!(header["required"], true);
    for (status, code) in [
        ("403", "passkey_step_up_required"),
        ("404", "credential_not_found"),
    ] {
        assert!(
            delete["responses"][status]["description"]
                .as_str()
                .unwrap()
                .contains(code)
        );
    }
}

#[test]
fn openapi_documents_all_passkey_and_vault_operations() {
    let spec: &Value = &SPEC;
    let vaults = "/api/v1/vault/libraries";
    let credentials = "/api/v1/auth/webauthn/credentials";
    for (path, method, status, request_fields, response_fields) in [
        (
            credentials.to_owned(),
            "get",
            "200",
            &[][..],
            &["id", "nickname", "transports", "createdAt", "updatedAt"][..],
        ),
        (
            format!("{credentials}/{{credentialId}}"),
            "delete",
            "200",
            &[],
            &["id", "deleted"],
        ),
        (
            "/api/v1/auth/webauthn/register/start".to_owned(),
            "post",
            "200",
            &["nickname", "stepUpToken"],
            &["challengeId", "publicKey"],
        ),
        (
            "/api/v1/auth/webauthn/step-up/start".to_owned(),
            "post",
            "200",
            &[],
            &["challengeId", "publicKey"],
        ),
        (
            "/api/v1/auth/webauthn/step-up/finish".to_owned(),
            "post",
            "200",
            &["challengeId", "credential"],
            &["stepUpToken", "expiresAt"],
        ),
        (
            "/api/v1/auth/webauthn/register/finish".to_owned(),
            "post",
            "201",
            &["challengeId", "nickname", "credential"],
            &["id", "nickname", "transports"],
        ),
        (
            vaults.to_owned(),
            "get",
            "200",
            &[],
            &[
                "id",
                "kind",
                "name",
                "currentRevisionClock",
                "unlocked",
                "unlockSessionId",
                "expiresAt",
                "authMethod",
            ],
        ),
        (
            vaults.to_owned(),
            "post",
            "201",
            &["name"],
            &["id", "kind", "unlocked", "createdAt", "updatedAt"],
        ),
        (
            format!("{vaults}/{{libraryId}}/unlock/start"),
            "post",
            "200",
            &[],
            &["challengeId", "libraryId", "publicKey"],
        ),
        (
            format!("{vaults}/{{libraryId}}/unlock/finish"),
            "post",
            "200",
            &["challengeId", "credential"],
            &[
                "unlockSessionId",
                "libraryId",
                "authMethod",
                "acr",
                "amr",
                "expiresAt",
                "createdAt",
            ],
        ),
        (
            format!("{vaults}/{{libraryId}}/lock"),
            "post",
            "200",
            &[],
            &["libraryId", "locked"],
        ),
    ] {
        let operation = &spec["paths"][&path][method];

        let input = resolve_property_schema(
            spec,
            &operation["requestBody"]["content"]["application/json"]["schema"],
        );
        for field in request_fields {
            assert!(
                input["properties"][field].is_object(),
                "{method} {path} request {field}"
            );
        }
        let response = resolve_property_schema(
            spec,
            &operation["responses"][status]["content"]["application/json"]["schema"],
        );
        let response = response
            .get("items")
            .map(|items| resolve_property_schema(spec, items))
            .unwrap_or(response);
        for field in response_fields {
            assert!(
                response["properties"][field].is_object(),
                "{method} {path} response {field}"
            );
        }
    }
    let start = &spec["paths"][format!("{vaults}/{{libraryId}}/unlock/start")]["post"];
    assert!(
        start["responses"]["409"]["description"]
            .as_str()
            .unwrap()
            .contains("passkey_required")
    );
    let finish = &spec["paths"][format!("{vaults}/{{libraryId}}/unlock/finish")]["post"];
    for (status, code) in [
        ("400", "webauthn_challenge_expired"),
        ("401", "webauthn_verification_failed"),
    ] {
        assert!(
            finish["responses"][status]["description"]
                .as_str()
                .unwrap()
                .contains(code)
        );
        assert!(finish["responses"][status]["content"]["application/json"]["schema"].is_object());
    }
    for (path, status, code) in [
        ("register/start", "403", "passkey_step_up_required"),
        ("step-up/start", "409", "passkey_required"),
        ("step-up/finish", "401", "webauthn_verification_failed"),
    ] {
        assert!(
            spec["paths"][format!("/api/v1/auth/webauthn/{path}")]["post"]["responses"][status]
                ["description"].as_str().unwrap().contains(code)
        );
    }
}

#[test]
fn openapi_documents_quick_capture_contracts() {
    let spec: &Value = &SPEC;
    let lookup = &spec["paths"]["/api/v1/nodes/lookup"]["get"];
    let batch = &spec["paths"]["/api/v1/libraries/{libraryId}/nodes/batch-create"]["post"];
    let create = &spec["paths"]["/api/v1/libraries/{libraryId}/nodes"]["post"];

    let lookup_parameters = lookup["parameters"].as_array().unwrap();
    for (name, required) in [("url", true), ("libraryId", false), ("includeVault", false)] {
        let parameter = lookup_parameters
            .iter()
            .find(|p| p["name"] == name)
            .unwrap();
        assert_eq!(parameter["in"], "query");
        assert_eq!(
            parameter["required"].as_bool().unwrap_or(false),
            required,
            "{name}"
        );
    }
    let lookup_response = resolve_property_schema(
        spec,
        &lookup["responses"]["200"]["content"]["application/json"]["schema"],
    );
    assert!(lookup_response["properties"]["normalizedUrl"].is_object());
    let matching_item =
        resolve_property_schema(spec, &lookup_response["properties"]["matches"]["items"]);
    for name in ["node", "libraryName", "path"] {
        assert!(matching_item["properties"][name].is_object());
    }
    let batch_request = resolve_property_schema(
        spec,
        &batch["requestBody"]["content"]["application/json"]["schema"],
    );
    for name in ["parentId", "folderTitle", "skipDuplicateUrls", "items"] {
        assert!(batch_request["properties"][name].is_object());
    }
    let items = &batch_request["properties"]["items"];
    assert_eq!(items["minItems"], 1);
    assert_eq!(items["maxItems"], 200);
    let item = resolve_property_schema(spec, &items["items"]);
    for name in ["title", "url", "meta"] {
        assert!(item["properties"][name].is_object());
    }
    let batch_response = resolve_property_schema(
        spec,
        &batch["responses"]["201"]["content"]["application/json"]["schema"],
    );
    for name in ["folder", "created", "skippedDuplicates"] {
        assert!(batch_response["properties"][name].is_object());
    }
    let create_request = &create["requestBody"]["content"]["application/json"]["schema"];
    assert_eq!(
        create_request["$ref"],
        "#/components/schemas/CreateNodeRequest"
    );
    let create_request = resolve_property_schema(spec, create_request);
    for name in ["nodeType", "parentId", "title", "url", "sortKey", "meta"] {
        assert!(create_request["properties"][name].is_object());
    }
    assert!(
        !create_request["required"]
            .as_array()
            .unwrap()
            .contains(&json!("meta"))
    );
}

#[test]
fn openapi_includes_bookmark_paths_and_auth_contract() {
    let spec: &Value = &SPEC;
    let paths = spec["paths"].as_object().expect("paths object");
    for path in [
        "/api/v1/libraries",
        "/api/v1/libraries/{libraryId}/tree",
        "/api/v1/libraries/{libraryId}/nodes",
        "/api/v1/nodes/{nodeId}",
        "/api/v1/sync/peers/register",
        "/api/v1/sync/session/start",
        "/api/v1/sync/preview/summary",
        "/api/v1/sync/preview",
        "/api/v1/sync/plans/{planId}/apply",
    ] {
        assert!(paths.contains_key(path), "{path} is documented");
    }

    assert!(
        paths.contains_key("/api/v1/client/meta"),
        "/api/v1/client/meta is documented"
    );
    let client_meta_get = &spec["paths"]["/api/v1/client/meta"]["get"];
    assert_eq!(
        client_meta_get["security"],
        json!([]),
        "/api/v1/client/meta must not require bearer authentication"
    );
    assert!(
        client_meta_get["parameters"]
            .as_array()
            .map(|parameters| {
                parameters
                    .iter()
                    .all(|parameter| parameter["name"] != SOURCE_HEADER)
            })
            .unwrap_or(true),
        "/api/v1/client/meta must not carry the X-Amagi-Oidc-Source header"
    );

    assert_eq!(
        spec["components"]["securitySchemes"]["bearerAuth"]["scheme"],
        "bearer"
    );
    let schemas = spec["components"]["schemas"]
        .as_object()
        .expect("schemas object");
    assert!(
        schemas.keys().all(|name| !name.starts_with("OpenApi")),
        "OpenAPI must not expose shadow OpenApi* schemas"
    );
    let create_node_schema = schemas
        .values()
        .find(|schema| {
            schema["properties"]["nodeType"].is_object()
                && schema["properties"]["parentId"].is_object()
                && schema["properties"]["sortKey"].is_object()
                && schema["properties"]["id"].is_null()
        })
        .expect("CreateNodeRequest schema is generated from real DTO");
    let required = create_node_schema["required"]
        .as_array()
        .expect("required fields array");
    assert!(required.contains(&json!("nodeType")));
    assert!(required.contains(&json!("title")));
    assert!(
        !required.contains(&json!("parentId")),
        "CreateNodeRequest.parent_id remains optional in the generated schema"
    );
    let node_type_schema =
        resolve_property_schema(spec, &create_node_schema["properties"]["nodeType"]);
    assert_eq!(
        node_type_schema["enum"],
        json!(["folder", "bookmark", "separator"])
    );
    let apply = &paths["/api/v1/sync/plans/{planId}/apply"]["post"];
    let sync_apply_schema = resolve_property_schema(
        spec,
        &apply["requestBody"]["content"]["application/json"]["schema"],
    );
    assert_eq!(
        sync_apply_schema["properties"]["confirm"]["type"],
        "boolean"
    );
    assert!(sync_apply_schema["properties"].get("previewId").is_none());
}

#[test]
fn openapi_documents_peer_input_and_output() {
    let paths = &SPEC["paths"];
    assert!(paths["/api/v1/bookmark-formats/decode"]["post"].is_object());
    assert!(paths["/api/v1/sync/plans/{planId}/peer-tree"]["get"].is_object());
}

#[test]
fn openapi_documents_enrichment_and_authenticated_binary_assets() {
    let spec: &Value = &SPEC;
    let enrich = &spec["paths"]["/api/v1/nodes/{nodeId}/enrich"]["post"];
    let asset = &spec["paths"]["/api/v1/assets/{assetId}"]["get"];
    for operation in [enrich, asset] {
        assert!(operation["responses"]["401"]["content"]["application/json"].is_object());
        assert!(operation["responses"]["404"]["content"]["application/json"].is_object());
    }

    assert_eq!(enrich["requestBody"]["required"], false);
    let options = resolve_property_schema(
        spec,
        &enrich["requestBody"]["content"]["application/json"]["schema"],
    );
    assert_eq!(
        options["properties"]["overwriteDescription"]["default"],
        false
    );
    assert_eq!(options["properties"]["fetchFavicon"]["default"], true);
    let response = resolve_property_schema(
        spec,
        &enrich["responses"]["200"]["content"]["application/json"]["schema"],
    );
    assert!(response["properties"]["node"].is_object());
    let fetched = resolve_property_schema(spec, &response["properties"]["fetched"]);
    for field in [
        "pageTitle",
        "description",
        "canonicalUrl",
        "faviconAssetId",
        "faviconError",
    ] {
        assert!(fetched["properties"][field].is_object());
    }
    for status in ["400", "403", "409", "502"] {
        assert!(enrich["responses"][status]["content"]["application/json"].is_object());
    }
    let content = asset["responses"]["200"]["content"].as_object().unwrap();
    assert_eq!(content.len(), FAVICON_CONTENT_TYPES.len());
    for mime in FAVICON_CONTENT_TYPES {
        assert_eq!(content[mime]["schema"]["format"], "binary");
    }
    for status in ["200", "304"] {
        for header in [
            "ETag",
            "Cache-Control",
            "Referrer-Policy",
            "Cross-Origin-Resource-Policy",
            "X-Content-Type-Options",
            "Content-Security-Policy",
        ] {
            assert!(asset["responses"][status]["headers"][header].is_object());
        }
    }
    assert!(asset["responses"]["304"].get("content").is_none());
    let asset_params = asset["parameters"].as_array().unwrap();
    assert!(
        asset_params.iter().any(|parameter| {
            parameter["name"] == "If-None-Match" && parameter["in"] == "header"
        })
    );
    assert!(
        asset_params.iter().any(|parameter| {
            parameter["name"] == "resource_token" && parameter["in"] == "query"
        })
    );

    let grants = &spec["paths"]["/api/v1/auth/resource-grants"]["post"];

    let grant_response = resolve_property_schema(
        spec,
        &grants["responses"]["200"]["content"]["application/json"]["schema"],
    );
    for field in ["grant", "issuedAt", "expiresAt", "childTtlSeconds"] {
        assert!(grant_response["properties"][field].is_object());
    }

    let vault_config = &spec["paths"]["/api/v1/vault/config"]["get"];

    assert!(
        vault_config["parameters"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["in"] == "query"
                && p["name"] == "origin"
                && !p["required"].as_bool().unwrap_or(false))
    );
    let vault_config_schema = resolve_property_schema(
        spec,
        &vault_config["responses"]["200"]["content"]["application/json"]["schema"],
    );
    for field in [
        "origin",
        "rpId",
        "rpName",
        "callerOriginAllowed",
        "unlockTtlSeconds",
    ] {
        assert!(vault_config_schema["properties"][field].is_object());
    }
    let client_meta_schema = resolve_property_schema(
        spec,
        &spec["paths"]["/api/v1/client/meta"]["get"]["responses"]["200"]["content"]["application/json"]
            ["schema"],
    );
    assert!(
        client_meta_schema["properties"]
            .get("vaultOrigin")
            .is_none()
    );
}

#[test]
fn openapi_documents_metadata_search_and_audit_events() {
    let spec: &Value = &SPEC;
    let paths = &spec["paths"];
    let patch = &paths["/api/v1/nodes/{nodeId}/meta"]["patch"];
    let search = &paths["/api/v1/search"]["get"];
    let audit = &paths["/api/v1/audit-events"]["get"];
    for operation in [patch, search, audit] {
        assert!(operation["responses"]["400"]["content"]["application/json"]["schema"].is_object());
    }

    assert!(patch["responses"]["404"]["content"]["application/json"]["schema"].is_object());
    assert!(search["responses"]["403"]["content"]["application/json"]["schema"].is_object());

    let patch_input = resolve_property_schema(
        spec,
        &patch["requestBody"]["content"]["application/json"]["schema"],
    );
    let node = resolve_property_schema(
        spec,
        &patch["responses"]["200"]["content"]["application/json"]["schema"],
    );
    let meta = resolve_property_schema(spec, &node["properties"]["meta"]);
    assert!(
        node["required"]
            .as_array()
            .unwrap()
            .contains(&json!("meta"))
    );
    for name in ["description", "tags", "starred", "readingState"] {
        assert!(patch_input["properties"][name].is_object());
        assert!(meta["properties"][name].is_object());
    }
    for name in ["pageTitle", "canonicalUrl", "faviconAssetId"] {
        assert!(meta["properties"][name].is_object());
    }

    for (operation, query_fields) in [
        (
            search,
            &[
                "q",
                "libraryId",
                "tags",
                "starred",
                "includeVault",
                "limit",
                "cursor",
            ][..],
        ),
        (audit, &["eventType", "libraryId", "peerId", "limit"][..]),
    ] {
        for field in query_fields {
            assert!(
                operation["parameters"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|param| param["in"] == "query" && param["name"] == *field),
                "missing query parameter {field}"
            );
        }
    }

    let page = resolve_property_schema(
        spec,
        &search["responses"]["200"]["content"]["application/json"]["schema"],
    );
    for name in ["items", "totalCount", "nextCursor"] {
        assert!(page["properties"][name].is_object());
    }
    let hit = resolve_property_schema(spec, &page["properties"]["items"]["items"]);
    for name in ["node", "libraryName", "path"] {
        assert!(hit["properties"][name].is_object());
    }

    let audit_response = resolve_property_schema(
        spec,
        &audit["responses"]["200"]["content"]["application/json"]["schema"],
    );
    assert_eq!(audit_response["type"], "array");
    let event = resolve_property_schema(spec, &audit_response["items"]);
    for name in [
        "id",
        "eventType",
        "userId",
        "spokeId",
        "resolvedNameSnapshot",
        "peerId",
        "browserFamily",
        "libraryId",
        "libraryName",
        "payload",
        "createdAt",
    ] {
        assert!(
            event["properties"].get(name).is_some(),
            "missing audit schema for {name}"
        );
    }
}

#[test]
fn openapi_documents_rebuild_and_sync_preview_history_schemas() {
    let spec: &Value = &SPEC;
    let rebuild = &spec["paths"]["/api/v1/sync/mappings/rebuild"]["post"];
    let history = &spec["paths"]["/api/v1/sync-previews"]["get"];
    for operation in [rebuild, history] {
        assert!(operation["responses"]["400"]["content"]["application/json"]["schema"].is_object());
    }
    let request = resolve_property_schema(
        spec,
        &rebuild["requestBody"]["content"]["application/json"]["schema"],
    );
    assert_eq!(
        request["required"],
        json!(["peerId", "libraryId", "localNodes"])
    );
    assert_eq!(request["properties"]["dryRun"]["default"], false);
    let node = resolve_property_schema(spec, &request["properties"]["localNodes"]["items"]);
    assert_eq!(
        node["required"],
        json!(["clientExternalId", "nodeType", "title"])
    );
    assert_eq!(
        resolve_property_schema(spec, &node["properties"]["nodeType"])["enum"],
        json!(["folder", "bookmark", "separator"])
    );
    let response = resolve_property_schema(
        spec,
        &rebuild["responses"]["200"]["content"]["application/json"]["schema"],
    );
    assert_eq!(
        response["required"],
        json!([
            "peerId",
            "libraryId",
            "profileId",
            "currentClock",
            "dryRun",
            "summary",
            "mappings"
        ])
    );
    let summary = resolve_property_schema(spec, &response["properties"]["summary"]);
    assert_eq!(
        summary["required"],
        json!([
            "preservedMappings",
            "createdMappings",
            "prunedMappings",
            "unmatchedServerNodes",
            "unmatchedLocalNodes"
        ])
    );
    let mapping = resolve_property_schema(spec, &response["properties"]["mappings"]["items"]);
    assert_eq!(
        mapping["required"],
        json!(["peerId", "serverNodeId", "clientExternalId"])
    );

    for name in ["peerId", "libraryId", "limit"] {
        assert!(
            history["parameters"]
                .as_array()
                .unwrap()
                .iter()
                .any(|parameter| {
                    parameter["name"] == name
                        && parameter["in"] == "query"
                        && parameter["required"] != true
                })
        );
    }
    let response = resolve_property_schema(
        spec,
        &history["responses"]["200"]["content"]["application/json"]["schema"],
    );
    assert_eq!(response["type"], "array");
    let item = resolve_property_schema(spec, &response["items"]);
    for name in [
        "id",
        "peerId",
        "browserFamily",
        "resolvedNameSnapshot",
        "libraryId",
        "libraryName",
        "baseClock",
        "toClock",
        "status",
        "summary",
        "expiresAt",
        "createdAt",
        "appliedAt",
    ] {
        assert!(item["properties"][name].is_object(), "{name} has a schema");
    }
}

#[test]
fn openapi_documents_sync_observability_contracts() {
    let spec: &Value = &SPEC;
    let paths = &spec["paths"];
    for (path, method) in [
        ("/api/v1/spokes", "get"),
        ("/api/v1/sync-peers", "get"),
        ("/api/v1/conflicts", "get"),
        ("/api/v1/conflicts/{conflictId}/resolve", "post"),
    ] {
        let operation = &paths[path][method];
        assert!(
            operation["responses"]["200"]["content"]["application/json"]["schema"].is_object(),
            "{path} has a response schema"
        );
    }

    let list = &paths["/api/v1/conflicts"]["get"];
    for name in ["state", "libraryId", "peerId"] {
        assert!(
            list["parameters"].as_array().unwrap().iter().any(|param| {
                param["name"] == name && param["in"] == "query" && param["required"] != true
            }),
            "optional {name} query parameter"
        );
    }
    assert!(
        list["responses"]["400"]["description"]
            .as_str()
            .unwrap()
            .contains("invalid_conflict_state")
    );
    let resolve = &paths["/api/v1/conflicts/{conflictId}/resolve"]["post"];

    for (status, code) in [
        ("400", "invalid_conflict_resolution"),
        ("404", "conflict_not_found"),
        ("409", "conflict_already_resolved"),
    ] {
        assert!(
            resolve["responses"][status]["description"]
                .as_str()
                .unwrap()
                .contains(code)
        );
        assert!(resolve["responses"][status]["content"]["application/json"]["schema"].is_object());
    }
    let body = resolve_property_schema(
        spec,
        &resolve["requestBody"]["content"]["application/json"]["schema"],
    );
    assert_eq!(body["required"], json!(["resolution"]));
    let resolution = resolve_property_schema(spec, &body["properties"]["resolution"]);
    assert_eq!(
        resolution["enum"],
        json!([
            "keep_server",
            "keep_local",
            "duplicate_both",
            "skip_or_exclude",
            "mark_resolved"
        ])
    );
}

fn assert_required_path_parameter(operation: &Value, name: &str) {
    let parameter = operation["parameters"]
        .as_array()
        .expect("parameters array")
        .iter()
        .find(|parameter| parameter["name"] == name && parameter["in"] == "path")
        .unwrap_or_else(|| panic!("{name} path parameter exists"));
    assert_eq!(parameter["required"], true);
}

fn assert_default_error_response(operation: &Value) {
    assert_eq!(
        operation["responses"]["default"]["content"]["application/json"]["schema"]["$ref"],
        "#/components/schemas/ApiErrorResponse"
    );
}

fn resolve_property_schema<'a>(spec: &'a Value, schema: &'a Value) -> &'a Value {
    let Some(reference) = schema.get("$ref").and_then(Value::as_str) else {
        return schema;
    };
    let name = reference
        .strip_prefix("#/components/schemas/")
        .expect("local schema ref");
    &spec["components"]["schemas"][name]
}

#[test]
fn vault_content_requires_the_unlock_context_and_excludes_enrichment() {
    let paths = &SPEC["paths"];
    for (method, path) in [
        ("get", "libraries/{libraryId}/tree"),
        ("get", "libraries/{libraryId}/revisions"),
        ("patch", "nodes/{nodeId}/meta"),
        ("post", "nodes/batch"),
    ] {
        let operation = &paths[format!("/api/v1/vault/{path}")][method];
        assert!(
            operation["parameters"]
                .as_array()
                .unwrap()
                .iter()
                .any(|p| p["name"] == "X-Amagi-Vault-Context" && p["required"] == true),
            "{method} {path}"
        );
    }
    assert!(paths.get("/api/v1/vault/nodes/{nodeId}/enrich").is_none());
}
