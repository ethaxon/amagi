use super::*;

#[tokio::test]
async fn sync_profile_deletion_retains_a_manual_profile_and_removes_dependents_under_rls() {
    use amagi_db::entities::{sync_profile_rules, sync_profile_targets};

    let (_postgres, admin, state, owner, other) = rls_state().await;
    let app = app_for(&state, owner);
    let first = call(&app, "GET", PROFILES, Value::Null, 200).await;
    let first = first[0]["id"].as_str().unwrap();
    let first_path = format!("{PROFILES}/{first}");
    assert_error(
        &app,
        "DELETE",
        &first_path,
        Value::Null,
        409,
        "last_enabled_manual_profile",
    )
    .await;

    let second = call(
        &app,
        "POST",
        PROFILES,
        json!({
            "name":"Second","mode":"manual","defaultDirection":"pull","conflictPolicy":"manual"
        }),
        201,
    )
    .await;
    let second = second["id"].as_str().unwrap();
    let second_path = format!("{PROFILES}/{second}");
    let foreign = app_for(&state, other);
    assert_error(
        &foreign,
        "DELETE",
        &second_path,
        Value::Null,
        404,
        "profile_not_found",
    )
    .await;
    let targets = call(
        &app,
        "POST",
        &format!("{second_path}/targets"),
        json!({"platform":"linux"}),
        201,
    )
    .await;
    let target = Uuid::parse_str(targets["targets"][0]["id"].as_str().unwrap()).unwrap();
    let rules = call(
        &app,
        "POST",
        &format!("{second_path}/rules"),
        json!({
            "ruleOrder":10,"action":"include","matcherType":"tag","matcherValue":"sample"
        }),
        201,
    )
    .await;
    let rule = Uuid::parse_str(rules["rules"][0]["id"].as_str().unwrap()).unwrap();

    assert_eq!(
        call(&app, "DELETE", &second_path, Value::Null, 200).await,
        json!({"deleted":true,"id":second})
    );
    assert_error(
        &app,
        "DELETE",
        &second_path,
        Value::Null,
        404,
        "profile_not_found",
    )
    .await;
    let db = admin.database.connection().unwrap();
    assert!(
        sync_profile_targets::Entity::find_by_id(target)
            .one(db)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        sync_profile_rules::Entity::find_by_id(rule)
            .one(db)
            .await
            .unwrap()
            .is_none()
    );
    let events = events_of_type(&app, "sync.profile.deleted").await;
    assert_eq!(events.len(), 1);
    assert_eq!(
        events[0]["payload"],
        json!({"profileId":second,"name":"Second"})
    );
    assert!(events[0]["libraryId"].is_null());

    let third = call(
        &app,
        "POST",
        PROFILES,
        json!({
            "name":"Third","mode":"manual","defaultDirection":"pull","conflictPolicy":"manual"
        }),
        201,
    )
    .await;
    let third_path = format!("{PROFILES}/{}", third["id"].as_str().unwrap());
    let (left, right) = tokio::join!(
        deletion_status(&app, &first_path),
        deletion_status(&app, &third_path),
    );
    assert!(matches!(
        (left.as_u16(), right.as_u16()),
        (200, 409) | (409, 200)
    ));
    assert_eq!(
        call(&app, "GET", PROFILES, Value::Null, 200)
            .await
            .as_array()
            .unwrap()
            .len(),
        1
    );
}
