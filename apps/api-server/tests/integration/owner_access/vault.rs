use super::*;

#[tokio::test]
async fn vault_endpoints_require_bearer_and_explicit_oidc_source() {
    let app = build_app(
        build_state(ApiServerConfig {
            default_oidc_source: Some("test".to_owned()),
            ..ApiServerConfig::default()
        })
        .await
        .unwrap(),
    );

    for (method, path) in [
        ("GET", CREDENTIALS),
        ("GET", "/api/v1/vault/config"),
        ("GET", VAULTS),
        ("POST", STEP_UP_START),
        ("POST", STEP_UP_FINISH),
    ] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header(header::AUTHORIZATION, "Bearer test")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let payload = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&payload).unwrap()["code"],
            "oidc_source_required"
        );
    }
}

#[tokio::test]
async fn passkey_ceremonies_and_vault_access_work_under_postgres_rls() {
    let (_postgres, admin, state, owner, other) = rls_state().await;
    let db = admin.database.connection().unwrap();
    let role_db = state.database.connection().unwrap();
    let owner_app = app_for(&state, owner);
    let other_app = app_for(&state, other);

    let normal = call(
        &owner_app,
        "POST",
        LIBRARIES,
        json!({"kind":"normal","name":"Public"}),
        201,
    )
    .await;
    let normal_id = normal["library"]["id"].as_str().unwrap();
    let normal_root = &normal["nodes"][0]["id"];
    let public_node = call(&owner_app, "POST", &format!("{LIBRARIES}/{normal_id}/nodes"),
        json!({"nodeType":"bookmark","parentId":normal_root,"title":"Shared keyword public","url":"https://example.test/public",
            "meta":{"description":" Public notes ", "tags":[" Test ","TEST"]}}), 201).await;
    let public_lookup = format!("{LOOKUP}?url=HTTPS%3A%2F%2FEXAMPLE.TEST%3A443%2Fpublic");
    assert_eq!(
        call(&owner_app, "GET", &public_lookup, Value::Null, 200).await,
        json!({"normalizedUrl":"https://example.test/public","matches":[{
            "node": public_node, "libraryKind":"normal","libraryName":"Public", "path":["Public"]
        }]})
    );
    assert_eq!(public_node["meta"]["description"], "Public notes");
    assert_eq!(public_node["meta"]["tags"], json!(["test"]));
    assert_eq!(
        call(&other_app, "GET", &public_lookup, Value::Null, 200).await["matches"],
        json!([])
    );
    for (path, code) in [
        (LOOKUP.to_owned(), "invalid_url"),
        (format!("{LOOKUP}?url=%20"), "invalid_url"),
        (
            format!("{public_lookup}&libraryId=invalid"),
            "library_id_invalid",
        ),
    ] {
        assert_error(&owner_app, "GET", &path, Value::Null, 400, code).await;
    }
    assert_eq!(
        call(
            &owner_app,
            "GET",
            &format!("{public_lookup}&includeVault=true"),
            Value::Null,
            200
        )
        .await["matches"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        call(
            &owner_app,
            "GET",
            &format!("{SEARCH}?q=keyword&includeVault=true"),
            Value::Null,
            200
        )
        .await["totalCount"],
        1
    );
    assert_error(
        &owner_app,
        "POST",
        VAULTS,
        json!({"name":" "}),
        400,
        "invalid_request",
    )
    .await;
    assert_error(
        &owner_app,
        "POST",
        LIBRARIES,
        json!({"kind":"vault","name":"Wrong endpoint"}),
        400,
        "vault_not_supported",
    )
    .await;

    let vault = call(
        &owner_app,
        "POST",
        VAULTS,
        json!({"name":"  Private vault  "}),
        201,
    )
    .await;
    let vault_id = vault["id"].as_str().unwrap();

    let vault_path = format!("{VAULTS}/{vault_id}");
    let unlock_start = format!("{vault_path}/unlock/start");
    let unlock_finish = format!("{vault_path}/unlock/finish");
    let lock_path = format!("{vault_path}/lock");
    let tree_path = format!("{vault_path}/tree");
    let search_all = format!("{SEARCH}?q=keyword&includeVault=true");
    let search_vault = format!("{search_all}&libraryId={vault_id}");
    let batch_path = format!("{vault_path}/nodes/batch-create");
    let private_lookup = format!("{LOOKUP}?url=https%3A%2F%2Fprivate.example.test%2Fbatch");
    let private_lookup_all = format!("{private_lookup}&includeVault=true");
    let private_lookup_vault = format!("{private_lookup_all}&libraryId={vault_id}");

    assert_eq!(vault["kind"], "vault");
    assert_eq!(vault["name"], "Private vault");
    assert_eq!(vault["currentRevisionClock"], 1);
    for field in ["unlockSessionId", "expiresAt", "authMethod"] {
        assert_eq!(vault.get(field), Some(&Value::Null), "{field}");
    }
    assert_eq!(vault["unlocked"], false);
    assert_eq!(
        call(&owner_app, "GET", VAULTS, Value::Null, 200).await,
        json!([vault])
    );
    assert_eq!(
        call(&other_app, "GET", VAULTS, Value::Null, 200).await,
        json!([])
    );
    assert_eq!(
        call(&owner_app, "GET", LIBRARIES, Value::Null, 200)
            .await
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_error(
        &other_app,
        "POST",
        &unlock_start,
        Value::Null,
        404,
        "library_not_found",
    )
    .await;
    assert_error(
        &owner_app,
        "POST",
        &format!("{VAULTS}/{normal_id}/unlock/start"),
        Value::Null,
        404,
        "library_not_found",
    )
    .await;
    assert_error(
        &owner_app,
        "POST",
        &unlock_start,
        Value::Null,
        409,
        "passkey_required",
    )
    .await;
    assert_error(
        &owner_app,
        "GET",
        &tree_path,
        Value::Null,
        403,
        "vault_unlock_required",
    )
    .await;
    assert_error(
        &owner_app,
        "GET",
        &search_all,
        Value::Null,
        403,
        "vault_unlock_required",
    )
    .await;
    for path in [&private_lookup_all, &private_lookup_vault] {
        assert_error(
            &owner_app,
            "GET",
            path,
            Value::Null,
            403,
            "vault_unlock_required",
        )
        .await;
    }
    assert_error(&owner_app, "POST", &batch_path,
        json!({"parentId":Uuid::now_v7(),"skipDuplicateUrls":true,"items":[{"title":"Locked","url":"https://private.example.test/batch"}]}),
        403, "vault_unlock_required").await;
    assert_eq!(
        call(
            &owner_app,
            "GET",
            &format!("{search_all}&libraryId={normal_id}"),
            Value::Null,
            200
        )
        .await["totalCount"],
        1
    );

    let origin = Url::parse("http://localhost:4174").unwrap();
    let mut authenticator = WebauthnAuthenticator::new(SoftPasskey::new(true));
    let registration = call(
        &owner_app,
        "POST",
        REGISTER_START,
        json!({"nickname":"  Test passkey  "}),
        200,
    )
    .await;
    assert_eq!(registration["publicKey"]["rp"]["id"], "localhost");
    let registration_response = authenticator
        .do_registration(
            origin.clone(),
            serde_json::from_value(json!({"publicKey": registration["publicKey"]})).unwrap(),
        )
        .unwrap();
    let mut registration_response = serde_json::to_value(registration_response).unwrap();
    registration_response["response"]["transports"] = json!(["internal", "hybrid"]);
    let registration_body =
        json!({"challengeId":registration["challengeId"],"credential":registration_response});
    assert_error(
        &other_app,
        "POST",
        REGISTER_FINISH,
        registration_body.clone(),
        400,
        "webauthn_challenge_expired",
    )
    .await;
    let passkey = call(
        &owner_app,
        "POST",
        REGISTER_FINISH,
        registration_body.clone(),
        201,
    )
    .await;
    assert_error(
        &owner_app,
        "POST",
        REGISTER_FINISH,
        registration_body,
        400,
        "webauthn_challenge_expired",
    )
    .await;
    assert_eq!(passkey["nickname"], "Test passkey");
    assert_eq!(passkey["transports"], json!(["internal", "hybrid"]));
    assert_eq!(passkey["rpId"], "localhost");
    assert_eq!(passkey["origin"], "http://localhost:4174");
    assert_eq!(passkey["availability"]["available"], true);
    assert_eq!(passkey.as_object().unwrap().len(), 8);
    let passkey_uuid = Uuid::parse_str(passkey["id"].as_str().unwrap()).unwrap();
    assert_eq!(
        call(&owner_app, "GET", CREDENTIALS, Value::Null, 200).await,
        json!([passkey])
    );
    assert_eq!(
        call(&other_app, "GET", CREDENTIALS, Value::Null, 200).await,
        json!([])
    );
    let delete_path = format!("{CREDENTIALS}/{passkey_uuid}");
    assert_error(
        &other_app,
        "DELETE",
        &delete_path,
        Value::Null,
        403,
        "passkey_step_up_required",
    )
    .await;
    let unscoped = role_db.begin().await.unwrap();
    assert_eq!(
        webauthn_credentials::Entity::find()
            .count(&unscoped)
            .await
            .unwrap(),
        0
    );
    set_current_user_id(&unscoped, CurrentUserId::new(other))
        .await
        .unwrap();
    assert!(
        webauthn_credentials::Entity::find_by_id(passkey_uuid)
            .one(&unscoped)
            .await
            .unwrap()
            .is_none()
    );
    assert_eq!(
        webauthn_credentials::Entity::delete_by_id(passkey_uuid)
            .exec(&unscoped)
            .await
            .unwrap()
            .rows_affected,
        0
    );
    unscoped.rollback().await.unwrap();

    let failed = call(&owner_app, "POST", &unlock_start, Value::Null, 200).await;
    let invalid_assertion = json!({"challengeId":failed["challengeId"],"credential":{}});
    assert_error(
        &owner_app,
        "POST",
        &unlock_finish,
        invalid_assertion.clone(),
        401,
        "webauthn_verification_failed",
    )
    .await;
    assert_error(
        &owner_app,
        "POST",
        &unlock_finish,
        invalid_assertion,
        400,
        "webauthn_challenge_expired",
    )
    .await;

    let second_vault = call(
        &owner_app,
        "POST",
        VAULTS,
        json!({"name":"Second vault"}),
        201,
    )
    .await;
    let second_id = second_vault["id"].as_str().unwrap();
    let second_path = format!("{VAULTS}/{second_id}");

    let second_assertion = assertion_for(
        &owner_app,
        &mut authenticator,
        &origin,
        &format!("{second_path}/unlock/start"),
    )
    .await;
    call(
        &owner_app,
        "POST",
        &format!("{second_path}/unlock/finish"),
        second_assertion,
        200,
    )
    .await;
    let second_tree = call(
        &owner_app,
        "GET",
        &format!("{second_path}/tree"),
        Value::Null,
        200,
    )
    .await;
    call(&owner_app, "POST", &format!("{second_path}/nodes"),
        json!({"nodeType":"bookmark","parentId":second_tree["nodes"][0]["id"],"title":"Shared keyword in locked vault","url":"https://private.example.test/locked"}), 201).await;
    call(
        &owner_app,
        "POST",
        &format!("{second_path}/lock"),
        Value::Null,
        200,
    )
    .await;
    let assertion = assertion_for(&owner_app, &mut authenticator, &origin, &unlock_start).await;
    assert_error(
        &owner_app,
        "POST",
        &format!("{VAULTS}/{second_id}/unlock/finish"),
        assertion.clone(),
        400,
        "webauthn_challenge_expired",
    )
    .await;
    assert_error(
        &other_app,
        "POST",
        &unlock_finish,
        assertion.clone(),
        400,
        "webauthn_challenge_expired",
    )
    .await;
    let session = call(&owner_app, "POST", &unlock_finish, assertion, 200).await;
    assert_eq!(session["libraryId"], vault_id);
    assert_eq!(session["acr"], "phr");
    assert_eq!(session["amr"], json!(["hwk", "user"]));
    assert_eq!(session["authMethod"], "webauthn");
    let created = DateTime::parse_from_rfc3339(session["createdAt"].as_str().unwrap()).unwrap();
    let expires = DateTime::parse_from_rfc3339(session["expiresAt"].as_str().unwrap()).unwrap();
    assert_eq!((expires - created).num_seconds(), 60);
    let vaults = call(&owner_app, "GET", VAULTS, Value::Null, 200).await;
    assert_eq!(vaults[0]["unlockSessionId"], session["unlockSessionId"]);
    assert_eq!(vaults[0]["authMethod"], "webauthn");
    assert_eq!(vaults[1]["id"], second_id);
    assert_eq!(vaults[1]["unlocked"], false);
    assert_error(
        &other_app,
        "GET",
        &tree_path,
        Value::Null,
        404,
        "library_not_found",
    )
    .await;

    // The same bearer identity on another surface has not completed the second factor.
    for (path, status) in [
        (&tree_path, 403),
        (&search_all, 403),
        (&private_lookup_all, 403),
    ] {
        let request = Request::builder()
            .uri(path)
            .header("authorization", "Bearer test")
            .header("x-amagi-oidc-source", "test")
            .header("x-amagi-vault-context", Uuid::now_v7().to_string())
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            response(&owner_app, request, status).await["code"],
            "vault_unlock_required"
        );
    }
    let tree = call(&owner_app, "GET", &tree_path, Value::Null, 200).await;
    let root = &tree["nodes"][0]["id"];
    let batch = json!({"parentId":root,"folderTitle":"Captured","skipDuplicateUrls":true,"items":[
        {"title":"Private capture","url":"https://private.example.test/batch","meta":{"tags":["secret"],"starred":true}},
        {"title":"Duplicate","url":"HTTPS://PRIVATE.EXAMPLE.TEST:443/batch"}
    ]});
    let captured = call(&owner_app, "POST", &batch_path, batch.clone(), 201).await;
    assert_eq!(captured["folder"]["title"], "Captured");
    assert_eq!(captured["skippedDuplicates"], 1);
    assert_eq!(captured["created"][0]["meta"]["starred"], true);
    assert_eq!(
        call(&owner_app, "GET", &private_lookup_vault, Value::Null, 200).await,
        json!({"normalizedUrl":"https://private.example.test/batch","matches":[{
            "node": captured["created"][0], "libraryKind":"vault","libraryName":"Private vault", "path":["Private vault","Captured"]
        }]})
    );
    for app in [&owner_app, &other_app] {
        assert_eq!(
            call(app, "GET", &private_lookup, Value::Null, 200).await["matches"],
            json!([])
        );
    }
    assert_eq!(
        call(&other_app, "GET", &private_lookup_vault, Value::Null, 200).await["matches"],
        json!([])
    );
    assert_error(
        &other_app,
        "POST",
        &batch_path,
        batch.clone(),
        404,
        "library_not_found",
    )
    .await;
    let create_node = json!({"nodeType":"bookmark","parentId":root,"title":"Shared keyword private","url":"https://private.example.test/bookmark"});
    let nodes_path = format!("{vault_path}/nodes");
    let node = call(&owner_app, "POST", &nodes_path, create_node.clone(), 201).await;
    let node_id = node["id"].as_str().unwrap();
    let node_path = format!("/api/v1/vault/nodes/{node_id}");
    for path in [
        format!("{LIBRARIES}/{vault_id}/tree"),
        format!("{LIBRARIES}/{vault_id}/revisions"),
        format!("{VAULTS}/{normal_id}/tree"),
        format!("/api/v1/nodes/{node_id}"),
    ] {
        call(&owner_app, "GET", &path, Value::Null, 404).await;
    }
    let meta_path = format!("{node_path}/meta");
    let move_path = format!("{node_path}/move");
    let delete_node = format!("{node_path}/delete");
    let restore_node = format!("{node_path}/restore");
    let revision_path = format!("{vault_path}/revisions");
    assert_eq!(
        call(&owner_app, "GET", &node_path, Value::Null, 200).await["node"]["id"],
        node_id
    );
    assert_eq!(
        call(
            &owner_app,
            "PATCH",
            &node_path,
            json!({"title":"Shared keyword renamed"}),
            200
        )
        .await["title"],
        "Shared keyword renamed"
    );
    assert_eq!(
        call(
            &owner_app,
            "PATCH",
            &meta_path,
            json!({"description":"Private metadata","tags":["secret"],"starred":true}),
            200
        )
        .await["meta"]["description"],
        "Private metadata"
    );
    call(
        &owner_app,
        "POST",
        &move_path,
        json!({"parentId":root,"sortKey":"moved"}),
        200,
    )
    .await;
    assert_eq!(
        call(
            &owner_app,
            "POST",
            &delete_node,
            json!({"recursive":false}),
            200
        )
        .await["isDeleted"],
        true
    );
    assert_eq!(
        call(&owner_app, "POST", &restore_node, json!({}), 200).await["isDeleted"],
        false
    );
    call(&owner_app, "GET", &revision_path, Value::Null, 200).await;

    assert_eq!(
        call(
            &owner_app,
            "GET",
            &format!("{SEARCH}?q=keyword"),
            Value::Null,
            200
        )
        .await["totalCount"],
        1
    );
    assert_eq!(
        call(&owner_app, "GET", &search_all, Value::Null, 200).await["totalCount"],
        2
    );
    assert_eq!(
        call(&owner_app, "GET", &search_vault, Value::Null, 200).await["items"][0]["node"]["id"],
        node_id
    );
    assert_error(
        &owner_app,
        "GET",
        &format!("{search_all}&libraryId={second_id}"),
        Value::Null,
        403,
        "vault_unlock_required",
    )
    .await;
    assert_error(
        &owner_app,
        "GET",
        &format!("{private_lookup_all}&libraryId={second_id}"),
        Value::Null,
        403,
        "vault_unlock_required",
    )
    .await;

    let second_session = call(
        &owner_app,
        "POST",
        &unlock_finish,
        assertion_for(&owner_app, &mut authenticator, &origin, &unlock_start).await,
        200,
    )
    .await;
    assert_ne!(
        session["unlockSessionId"],
        second_session["unlockSessionId"]
    );
    assert_eq!(
        call(&owner_app, "POST", &lock_path, Value::Null, 200).await,
        json!({"libraryId":vault_id,"locked":true})
    );
    for (method, path, body) in [
        ("GET", tree_path.as_str(), Value::Null),
        ("GET", node_path.as_str(), Value::Null),
        ("GET", revision_path.as_str(), Value::Null),
        ("GET", search_all.as_str(), Value::Null),
        ("GET", search_vault.as_str(), Value::Null),
        ("GET", private_lookup_vault.as_str(), Value::Null),
        ("POST", nodes_path.as_str(), create_node),
        ("POST", batch_path.as_str(), batch),
        ("PATCH", node_path.as_str(), json!({"title":"Locked"})),
        ("PATCH", meta_path.as_str(), json!({"starred":false})),
        ("POST", move_path.as_str(), json!({"parentId":root})),
        ("POST", delete_node.as_str(), json!({"recursive":false})),
        ("POST", restore_node.as_str(), json!({})),
    ] {
        assert_error(&owner_app, method, path, body, 403, "vault_unlock_required").await;
    }
    let after_lock = call(&owner_app, "GET", VAULTS, Value::Null, 200).await;
    assert_eq!(after_lock[0]["unlockSessionId"], Value::Null);
    assert_eq!(after_lock[0]["unlocked"], false);

    let expiring = call(
        &owner_app,
        "POST",
        &unlock_finish,
        assertion_for(&owner_app, &mut authenticator, &origin, &unlock_start).await,
        200,
    )
    .await;
    let expiring_id = Uuid::parse_str(expiring["unlockSessionId"].as_str().unwrap()).unwrap();
    vault_unlock_sessions::ActiveModel {
        id: Set(expiring_id),
        expires_at: Set(DateTime::UNIX_EPOCH.fixed_offset()),
        ..Default::default()
    }
    .update(db)
    .await
    .unwrap();
    assert_eq!(
        vault_unlock_sessions::Entity::find_by_id(expiring_id)
            .one(db)
            .await
            .unwrap()
            .unwrap()
            .revoked_at,
        None
    );
    assert_error(
        &owner_app,
        "GET",
        &tree_path,
        Value::Null,
        403,
        "vault_unlock_required",
    )
    .await;
    assert_error(
        &owner_app,
        "GET",
        &search_vault,
        Value::Null,
        403,
        "vault_unlock_required",
    )
    .await;
    let stored = webauthn_credentials::Entity::find_by_id(passkey_uuid)
        .one(db)
        .await
        .unwrap()
        .unwrap();
    assert!(!stored.credential_id.is_empty() && !stored.public_key.is_empty());
    assert!(stored.sign_count > 0);
    assert_eq!(stored.passkey_json["cred"]["counter"], stored.sign_count);

    let pending = assertion_for(&owner_app, &mut authenticator, &origin, &unlock_start).await;
    let missing_id = format!("{CREDENTIALS}/{}", Uuid::now_v7());
    for path in [&delete_path, &missing_id] {
        assert_error(
            &owner_app,
            "DELETE",
            path,
            Value::Null,
            403,
            "passkey_step_up_required",
        )
        .await;
        for token in ["malformed".to_owned(), Uuid::now_v7().to_string()] {
            assert_eq!(
                delete_passkey(&owner_app, path, &token, 403).await["code"],
                "passkey_step_up_required"
            );
        }
    }

    let assertion = assertion_for(&owner_app, &mut authenticator, &origin, STEP_UP_START).await;
    let step_up = call(&owner_app, "POST", STEP_UP_FINISH, assertion, 200).await;
    let token = step_up["stepUpToken"].as_str().unwrap();
    assert_eq!(
        delete_passkey(&other_app, &delete_path, token, 403).await["code"],
        "passkey_step_up_required"
    );
    assert_eq!(
        delete_passkey(&owner_app, &missing_id, token, 404).await["code"],
        "credential_not_found"
    );
    assert_eq!(
        delete_passkey(&owner_app, &delete_path, token, 403).await["code"],
        "passkey_step_up_required"
    );

    let assertion = assertion_for(&owner_app, &mut authenticator, &origin, STEP_UP_START).await;
    let step_up = call(&owner_app, "POST", STEP_UP_FINISH, assertion, 200).await;
    let token = step_up["stepUpToken"].as_str().unwrap();
    assert_eq!(
        delete_passkey(&owner_app, &delete_path, token, 200).await,
        json!({"deleted":true,"id":passkey_uuid})
    );
    assert_eq!(
        delete_passkey(&owner_app, &delete_path, token, 403).await["code"],
        "passkey_step_up_required"
    );
    assert_error(
        &owner_app,
        "POST",
        &unlock_finish,
        pending,
        401,
        "webauthn_verification_failed",
    )
    .await;
    assert_eq!(
        call(&owner_app, "GET", CREDENTIALS, Value::Null, 200).await,
        json!([])
    );

    let events = call(&owner_app, "GET", "/api/v1/audit-events", Value::Null, 200).await;
    let events = events.as_array().unwrap();
    for (event_type, count) in [
        ("webauthn.registered", 1),
        ("webauthn.credential.deleted", 1),
        ("vault.library.created", 2),
        ("vault.step_up.started", 6),
        ("vault.unlock.failed", 2),
        ("vault.unlock.succeeded", 4),
        ("vault.locked", 2),
        ("bookmark.batch.create", 1),
    ] {
        assert_eq!(
            events
                .iter()
                .filter(|event| event["eventType"] == event_type)
                .count(),
            count,
            "{event_type}"
        );
    }
    let succeeded = events
        .iter()
        .find(|event| event["eventType"] == "vault.unlock.succeeded")
        .unwrap();
    assert_eq!(succeeded["payload"]["ttlSeconds"], 60);
    for event in events {
        let payload = event["payload"].to_string();
        for private in [
            "Private vault",
            "Shared keyword",
            "Private metadata",
            "private.example.test",
            "Test passkey",
            "Private capture",
        ] {
            assert!(
                !payload.contains(private),
                "private payload in {}",
                event["eventType"]
            );
        }
    }
}

#[tokio::test]
async fn additional_passkeys_require_a_single_use_owner_bound_step_up_under_postgres_rls() {
    let (_postgres, _, state, owner, other) = rls_state().await;
    let db = state.database.connection().unwrap();
    let owner_app = app_for(&state, owner);
    let other_app = app_for(&state, other);
    assert_error(
        &owner_app,
        "POST",
        STEP_UP_START,
        Value::Null,
        409,
        "passkey_required",
    )
    .await;

    let origin = Url::parse("http://localhost:4174").unwrap();
    let mut first_authenticator = WebauthnAuthenticator::new(SoftPasskey::new(true));
    let mut second_authenticator = WebauthnAuthenticator::new(SoftPasskey::new(true));
    let first = call(&owner_app, "POST", REGISTER_START, json!({}), 200).await;
    let concurrent = call(
        &owner_app,
        "POST",
        REGISTER_START,
        json!({"stepUpToken":null}),
        200,
    )
    .await;
    let first = call(
        &owner_app,
        "POST",
        REGISTER_FINISH,
        registration_response(&mut first_authenticator, &origin, &first),
        201,
    )
    .await;
    assert_error(
        &owner_app,
        "POST",
        REGISTER_FINISH,
        registration_response(&mut second_authenticator, &origin, &concurrent),
        403,
        "passkey_step_up_required",
    )
    .await;
    for body in [
        json!({}),
        json!({"stepUpToken":"invalid"}),
        json!({"stepUpToken":Uuid::now_v7()}),
    ] {
        assert_error(
            &owner_app,
            "POST",
            REGISTER_START,
            body,
            403,
            "passkey_step_up_required",
        )
        .await;
    }
    let rejected = call(&owner_app, "POST", STEP_UP_START, Value::Null, 200).await;
    assert_error(
        &owner_app,
        "POST",
        STEP_UP_FINISH,
        json!({"challengeId": rejected["challengeId"], "credential": {}}),
        401,
        "webauthn_verification_failed",
    )
    .await;

    let mut other_authenticator = WebauthnAuthenticator::new(SoftPasskey::new(true));
    let other_challenge = call(&other_app, "POST", REGISTER_START, json!({}), 200).await;
    call(
        &other_app,
        "POST",
        REGISTER_FINISH,
        registration_response(&mut other_authenticator, &origin, &other_challenge),
        201,
    )
    .await;

    let assertion =
        assertion_for(&owner_app, &mut first_authenticator, &origin, STEP_UP_START).await;
    assert_error(
        &other_app,
        "POST",
        STEP_UP_FINISH,
        assertion.clone(),
        401,
        "webauthn_verification_failed",
    )
    .await;
    let started = Utc::now();
    let step_up = call(&owner_app, "POST", STEP_UP_FINISH, assertion.clone(), 200).await;
    let expires = DateTime::parse_from_rfc3339(step_up["expiresAt"].as_str().unwrap()).unwrap();
    assert!(expires >= started + chrono::TimeDelta::minutes(5));
    assert!(expires <= Utc::now() + chrono::TimeDelta::minutes(5));
    assert_error(
        &owner_app,
        "POST",
        STEP_UP_FINISH,
        assertion.clone(),
        401,
        "webauthn_verification_failed",
    )
    .await;
    let token = json!({"stepUpToken": step_up["stepUpToken"]});
    assert_error(
        &other_app,
        "POST",
        REGISTER_START,
        token.clone(),
        403,
        "passkey_step_up_required",
    )
    .await;
    let second = call(&owner_app, "POST", REGISTER_START, token.clone(), 200).await;
    assert_error(
        &owner_app,
        "POST",
        REGISTER_START,
        token,
        403,
        "passkey_step_up_required",
    )
    .await;
    let second = call(
        &owner_app,
        "POST",
        REGISTER_FINISH,
        registration_response(&mut second_authenticator, &origin, &second),
        201,
    )
    .await;
    assert_ne!(first["id"], second["id"]);
    assert_eq!(
        call(&owner_app, "GET", CREDENTIALS, Value::Null, 200)
            .await
            .as_array()
            .unwrap()
            .len(),
        2
    );

    let txn = db.begin().await.unwrap();
    set_current_user_id(&txn, CurrentUserId::new(owner))
        .await
        .unwrap();
    let first_id = Uuid::parse_str(first["id"].as_str().unwrap()).unwrap();
    let credential = webauthn_credentials::Entity::find_by_id(first_id)
        .one(&txn)
        .await
        .unwrap()
        .unwrap();
    assert!(credential.sign_count > 0);
    assert_eq!(
        credential.passkey_json["cred"]["counter"],
        credential.sign_count
    );
    assert_eq!(
        vault_unlock_sessions::Entity::find()
            .count(&txn)
            .await
            .unwrap(),
        0
    );
    txn.rollback().await.unwrap();

    let events = call(&owner_app, "GET", "/api/v1/audit-events", Value::Null, 200).await;
    let events = events.as_array().unwrap();
    for (event_type, count, payload) in [
        ("webauthn.step_up.started", 2, json!({"rpId": "localhost"})),
        ("webauthn.step_up.succeeded", 1, json!({})),
        (
            "webauthn.step_up.failed",
            2,
            json!({"code":"webauthn_verification_failed"}),
        ),
    ] {
        let matching: Vec<_> = events
            .iter()
            .filter(|event| event["eventType"] == event_type)
            .collect();
        assert_eq!(matching.len(), count, "{event_type}");
        for event in matching {
            assert_eq!(event["payload"], payload);
            assert_eq!(event["libraryId"], Value::Null);
        }
    }
}

fn current_totp_code(secret_base32: &str) -> String {
    let secret = totp_rs::Secret::try_from_base32(secret_base32).unwrap();
    let totp = totp_rs::Builder::new()
        .with_algorithm(totp_rs::Algorithm::SHA1)
        .with_digits(6)
        .with_skew(1)
        .with_step_duration(30)
        .with_secret(secret)
        .build()
        .unwrap();
    totp.generate_current().to_string()
}

#[tokio::test]
async fn totp_recovery_codes_and_multi_origin_webauthn_work_under_rls() {
    let (_postgres, role_url) = start_amagi_rls_postgres().await;
    let mut role_cfg = config(&role_url, false);
    role_cfg.vault.webauthn.additional_origins=serde_json::from_value(json!([{"type":"exact_array","value":["https://new-dashboard.example.test","chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]}])).unwrap();
    let state = build_state(role_cfg).await.unwrap();
    let role_db = state.database.connection().unwrap();
    let owner = Uuid::now_v7();
    let other = Uuid::now_v7();
    for id in [owner, other] {
        let txn = role_db.begin().await.unwrap();
        set_current_user_id(&txn, CurrentUserId::new(id))
            .await
            .unwrap();
        users::ActiveModel {
            id: Set(id),
            status: Set("active".to_owned()),
            ..Default::default()
        }
        .insert(&txn)
        .await
        .unwrap();
        txn.commit().await.unwrap();
    }
    let owner_app = app_for(&state, owner);
    let other_app = app_for(&state, other);

    // 1. Initial TOTP status is disabled.
    let status = call(
        &owner_app,
        "GET",
        "/api/v1/auth/totp/status",
        Value::Null,
        200,
    )
    .await;
    assert_eq!(status["enabled"], false);
    assert_eq!(status["recoveryCodesRemaining"], 0);

    // 2. Enroll TOTP (first vault factor requires no step-up) and verify sidecar step-up token.
    let setup = call(
        &owner_app,
        "POST",
        "/api/v1/auth/totp/setup/start",
        json!({}),
        200,
    )
    .await;
    let setup_id = setup["setupId"].as_str().unwrap();
    let secret = setup["secret"].as_str().unwrap();
    assert!(
        setup["otpauthUri"]
            .as_str()
            .unwrap()
            .starts_with("otpauth://totp/")
    );
    let initial_code = current_totp_code(secret);
    let finished = call(
        &owner_app,
        "POST",
        "/api/v1/auth/totp/setup/finish",
        json!({ "setupId": setup_id, "code": initial_code }),
        201,
    )
    .await;
    assert_eq!(finished["status"]["enabled"], true);
    assert_eq!(finished["status"]["recoveryCodesRemaining"], 10);
    let recovery_codes: Vec<String> = finished["recoveryCodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_owned())
        .collect();
    assert_eq!(recovery_codes.len(), 10);
    let sidecar_token = finished["stepUpToken"].as_str().unwrap().to_owned();

    // RLS: another user still sees disabled TOTP.
    assert_eq!(
        call(
            &other_app,
            "GET",
            "/api/v1/auth/totp/status",
            Value::Null,
            200
        )
        .await["enabled"],
        false
    );

    // Replay of the exact same TOTP code in the same time step must fail.
    assert_error(
        &owner_app,
        "POST",
        "/api/v1/auth/totp/step-up",
        json!({ "code": initial_code }),
        401,
        "totp_verification_failed",
    )
    .await;

    // 3. Use the sidecar stepUpToken to register a Dashboard Passkey immediately.
    let mut primary_auth = WebauthnAuthenticator::new(SoftPasskey::new(true));
    let primary_origin = Url::parse("http://localhost:4174").unwrap();
    let reg_start = call_with_headers(
        &owner_app,
        "POST",
        REGISTER_START,
        json!({ "nickname": "Primary Dashboard Key", "stepUpToken": sidecar_token }),
        &[("origin", "http://localhost:4174")],
        200,
    )
    .await;
    assert_eq!(reg_start["rpId"], "localhost");
    assert_eq!(reg_start["origin"], "http://localhost:4174");
    assert_eq!(reg_start["rpMode"], "origin");
    let reg_cred = primary_auth
        .do_registration(
            primary_origin.clone(),
            serde_json::from_value(json!({ "publicKey": reg_start["publicKey"] })).unwrap(),
        )
        .unwrap();
    let primary_cred = call_with_headers(
        &owner_app,
        "POST",
        REGISTER_FINISH,
        json!({ "challengeId": reg_start["challengeId"], "credential": reg_cred }),
        &[("origin", "http://localhost:4174")],
        201,
    )
    .await;
    let primary_cred_id = primary_cred["id"].as_str().unwrap().to_owned();
    assert_eq!(primary_cred["rpId"], "localhost");
    assert_eq!(primary_cred["origin"], "http://localhost:4174");
    assert_eq!(primary_cred["availability"]["available"], true);
    assert_eq!(primary_cred["availability"]["matchMode"], "origin");

    // 4. Create a Vault library and unlock it using a single-use recovery code!
    let vault = call(&owner_app, "POST", VAULTS, json!({ "name": "Secret" }), 201).await;
    let vault_id = vault["id"].as_str().unwrap();
    let unlock_totp_path = format!("{VAULTS}/{vault_id}/unlock/totp");
    let unlocked = call(
        &owner_app,
        "POST",
        &unlock_totp_path,
        json!({ "recoveryCode": recovery_codes[0] }),
        200,
    )
    .await;
    assert_eq!(unlocked["authMethod"], "recovery_code");
    assert_eq!(unlocked["acr"], "aal2");
    assert_eq!(unlocked["amr"], json!(["recovery"]));
    // Reusing the same recovery code must fail.
    assert_error(
        &owner_app,
        "POST",
        &unlock_totp_path,
        json!({ "recoveryCode": recovery_codes[0] }),
        401,
        "totp_verification_failed",
    )
    .await;
    let status_after_use = call(
        &owner_app,
        "GET",
        "/api/v1/auth/totp/status",
        Value::Null,
        200,
    )
    .await;
    assert_eq!(status_after_use["recoveryCodesRemaining"], 9);

    // 5. Simulate Dashboard domain migration to `https://new-dashboard.example.test`.
    // Old passkey is marked unavailable (`origin_mismatch`), and WebAuthn unlock fails cleanly.
    let creds_on_new_domain = call_with_headers(
        &owner_app,
        "GET",
        CREDENTIALS,
        Value::Null,
        &[("origin", "https://new-dashboard.example.test")],
        200,
    )
    .await;
    assert_eq!(creds_on_new_domain[0]["availability"]["available"], false);
    assert_eq!(
        creds_on_new_domain[0]["availability"]["unavailableReason"],
        "origin_mismatch"
    );
    let unlock_err = call_with_headers(
        &owner_app,
        "POST",
        &format!("{VAULTS}/{vault_id}/unlock/start"),
        json!({}),
        &[("origin", "https://new-dashboard.example.test")],
        409,
    )
    .await;
    assert_eq!(unlock_err["code"], "passkey_origin_incompatible");

    // 6. Escape the domain-change deadlock using TOTP/recovery step-up to register a new-domain passkey!
    let step_up = call(
        &owner_app,
        "POST",
        "/api/v1/auth/totp/step-up",
        json!({ "recoveryCode": recovery_codes[1] }),
        200,
    )
    .await;
    assert_eq!(step_up["method"], "recovery_code");
    assert_eq!(step_up["recoveryCodesRemaining"], 8);
    let step_up_token = step_up["stepUpToken"].as_str().unwrap();

    let mut new_domain_auth = WebauthnAuthenticator::new(SoftPasskey::new(true));
    let new_origin = Url::parse("https://new-dashboard.example.test").unwrap();
    let new_reg_start = call_with_headers(
        &owner_app,
        "POST",
        REGISTER_START,
        json!({ "nickname": "Migrated Domain Key", "stepUpToken": step_up_token }),
        &[("origin", "https://new-dashboard.example.test")],
        200,
    )
    .await;
    assert_eq!(new_reg_start["rpId"], "new-dashboard.example.test");
    assert_eq!(
        new_reg_start["origin"],
        "https://new-dashboard.example.test"
    );
    let new_reg_cred = new_domain_auth
        .do_registration(
            new_origin.clone(),
            serde_json::from_value(json!({ "publicKey": new_reg_start["publicKey"] })).unwrap(),
        )
        .unwrap();
    let new_cred = call_with_headers(
        &owner_app,
        "POST",
        REGISTER_FINISH,
        json!({ "challengeId": new_reg_start["challengeId"], "credential": new_reg_cred }),
        &[("origin", "https://new-dashboard.example.test")],
        201,
    )
    .await;
    assert_eq!(new_cred["availability"]["available"], true);
    assert_eq!(new_cred["availability"]["matchMode"], "origin");

    // 7. Extension origin sees Scheme B compatibility for primary Dashboard passkey AND can start
    // Scheme A registration (omitting `publicKey.rp.id` for Chromium/WebExtension native RP).
    let ext_origin = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    let creds_in_ext = call_with_headers(
        &owner_app,
        "GET",
        CREDENTIALS,
        Value::Null,
        &[("origin", ext_origin)],
        200,
    )
    .await;
    let primary_in_ext = creds_in_ext
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == primary_cred_id)
        .unwrap();
    assert_eq!(primary_in_ext["availability"]["available"], true);
    assert_eq!(primary_in_ext["availability"]["matchMode"], "shared");

    let ext_step_up = call(
        &owner_app,
        "POST",
        "/api/v1/auth/totp/step-up",
        json!({ "recoveryCode": recovery_codes[2] }),
        200,
    )
    .await;
    let ext_reg_start = call_with_headers(
        &owner_app,
        "POST",
        REGISTER_START,
        json!({
            "nickname": "Extension Native Key",
            "stepUpToken": ext_step_up["stepUpToken"],
            "rpMode": "origin"
        }),
        &[("origin", ext_origin)],
        200,
    )
    .await;
    assert_eq!(ext_reg_start["rpId"], ext_origin);
    assert_eq!(ext_reg_start["rpMode"], "origin");
    assert!(ext_reg_start["publicKey"]["rp"].get("id").is_none());

    // Extension unlock automatically falls back to Scheme B (`localhost`) when no Scheme A key exists yet.
    let ext_unlock_start = call_with_headers(
        &owner_app,
        "POST",
        &format!("{VAULTS}/{vault_id}/unlock/start"),
        json!({}),
        &[("origin", ext_origin)],
        200,
    )
    .await;
    assert_eq!(ext_unlock_start["rpId"], "localhost");
    assert_eq!(ext_unlock_start["matchMode"], "shared");
    assert_eq!(ext_unlock_start["publicKey"]["rpId"], "localhost");

    // 8. Delete old passkey using TOTP step-up token!
    let del_step_up = call(
        &owner_app,
        "POST",
        "/api/v1/auth/totp/step-up",
        json!({ "recoveryCode": recovery_codes[3] }),
        200,
    )
    .await;
    delete_passkey(
        &owner_app,
        &format!("{CREDENTIALS}/{primary_cred_id}"),
        del_step_up["stepUpToken"].as_str().unwrap(),
        200,
    )
    .await;

    // 9. Regenerate recovery codes with step-up token.
    let regen_step_up = call(
        &owner_app,
        "POST",
        "/api/v1/auth/totp/step-up",
        json!({ "recoveryCode": recovery_codes[4] }),
        200,
    )
    .await;
    let regenerated = call_with_headers(
        &owner_app,
        "POST",
        "/api/v1/auth/totp/recovery-codes/regenerate",
        Value::Null,
        &[(
            "x-amagi-step-up-token",
            regen_step_up["stepUpToken"].as_str().unwrap(),
        )],
        200,
    )
    .await;
    assert_eq!(regenerated["recoveryCodesRemaining"], 10);
    let fresh_codes: Vec<String> = regenerated["recoveryCodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_owned())
        .collect();
    // Old unused recovery code no longer works.
    assert_error(
        &owner_app,
        "POST",
        "/api/v1/auth/totp/step-up",
        json!({ "recoveryCode": recovery_codes[5] }),
        401,
        "totp_verification_failed",
    )
    .await;

    // 10. Rate limit after 5 consecutive failures.
    for _ in 0..4 {
        assert_error(
            &owner_app,
            "POST",
            "/api/v1/auth/totp/step-up",
            json!({ "recoveryCode": "0000-0000-0000" }),
            401,
            "totp_verification_failed",
        )
        .await;
    }
    // 6th attempt is rate-limited even with a valid recovery code!
    assert_error(
        &owner_app,
        "POST",
        "/api/v1/auth/totp/step-up",
        json!({ "recoveryCode": fresh_codes[0] }),
        429,
        "totp_rate_limited",
    )
    .await;

    // 11. Disable TOTP using the migrated domain passkey step-up!
    let passkey_step_up_start = call_with_headers(
        &owner_app,
        "POST",
        STEP_UP_START,
        json!({}),
        &[("origin", "https://new-dashboard.example.test")],
        200,
    )
    .await;
    let passkey_assertion = new_domain_auth
        .do_authentication(
            new_origin,
            serde_json::from_value(json!({ "publicKey": passkey_step_up_start["publicKey"] }))
                .unwrap(),
        )
        .unwrap();
    let passkey_step_up_finish = call_with_headers(
        &owner_app,
        "POST",
        STEP_UP_FINISH,
        json!({
            "challengeId": passkey_step_up_start["challengeId"],
            "credential": passkey_assertion
        }),
        &[("origin", "https://new-dashboard.example.test")],
        200,
    )
    .await;
    let disabled = call_with_headers(
        &owner_app,
        "DELETE",
        "/api/v1/auth/totp",
        Value::Null,
        &[(
            "x-amagi-step-up-token",
            passkey_step_up_finish["stepUpToken"].as_str().unwrap(),
        )],
        200,
    )
    .await;
    assert_eq!(disabled["disabled"], true);
    assert_eq!(
        call(
            &owner_app,
            "GET",
            "/api/v1/auth/totp/status",
            Value::Null,
            200
        )
        .await["enabled"],
        false
    );
}

#[tokio::test]
async fn vault_config_requires_authentication_and_returns_structured_client_settings() {
    let mut config = ApiServerConfig {
        default_oidc_source: Some("test".to_owned()),
        ..ApiServerConfig::default()
    };
    config.vault.webauthn.rp_id = "vault.example.test".to_owned();
    config.vault.webauthn.rp_origin = "https://vault.example.test".to_owned();
    config.vault.webauthn.rp_name = "Amagi Vault".to_owned();
    config.vault.unlock_ttl_seconds = 600;

    let unauthenticated_app = build_app(build_state(config.clone()).await.unwrap());
    let unauthenticated = unauthenticated_app
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/v1/vault/config")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unauthenticated.status(), StatusCode::UNAUTHORIZED);

    let mut state = build_state(config).await.unwrap();
    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound {
        user_id: Uuid::now_v7(),
    });
    let app = build_app(state);
    let payload = call(&app, "GET", "/api/v1/vault/config", Value::Null, 200).await;
    assert_eq!(payload["origin"], "https://vault.example.test");
    assert_eq!(payload["rpId"], "vault.example.test");
    assert_eq!(payload["rpName"], "Amagi Vault");
    assert_eq!(payload["callerOriginAllowed"], true);
    assert_eq!(payload["unlockTtlSeconds"], 600);
    assert!(payload.get("additionalOrigins").is_none());
    let uri = "/api/v1/vault/config?origin=https%3A%2F%2Funtrusted.example";
    assert_eq!(
        call(&app, "GET", uri, Value::Null, 200).await["callerOriginAllowed"],
        false
    );
    assert_eq!(
        call_with_headers(
            &app,
            "GET",
            uri,
            Value::Null,
            &[("origin", "https://vault.example.test")],
            200
        )
        .await["callerOriginAllowed"],
        true
    );
}
