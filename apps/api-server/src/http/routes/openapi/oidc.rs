use serde_json::{Value, json};

use super::paths;

pub(super) fn document(spec: &mut Value) {
    let source = json!({"name":"source","in":"path","required":true,"schema":{"type":"string"}});
    let query = |name: &str, required: bool| json!({"name":name,"in":"query","required":required,"schema":{"type":"string"}});
    let callback = json!([source, query("code", true), query("state", true)]);
    let string = json!({"type":"string"});
    let body = |required: &str, properties: Value| json!({"required":true,"content":{"application/json":{"schema":{"type":"object","properties":properties,"required":[required]}}}});
    let mut add = |route: &str,
                   method: &str,
                   summary: &str,
                   parameters: Value,
                   request: Option<Value>,
                   redirect: Option<&str>| {
        let mut operation = json!({
            "tags":["oidc"],"summary":summary,"parameters":parameters,
            "security":[],
            "responses":{"default":{"description":"OIDC authentication error"}}
        });
        if let Some(status) = redirect {
            operation["responses"][status] = json!({"description":"Browser redirect","headers":{"Location":{"schema":{"type":"string"}}}});
        } else {
            operation["responses"]["200"] = json!({"description":summary,"content":{"application/json":{"schema":{"type":"object"}}}});
        }
        if let Some(body) = request {
            operation["requestBody"] = body;
        }
        if route == paths::OIDC_USER_INFO {
            operation["security"] = json!([{"bearerAuth":[]}]);
        }
        spec["paths"][format!("{}{route}", paths::V1)][method] = operation;
    };
    add(
        paths::OIDC_CONFIG,
        "get",
        "Read the public OIDC client configuration",
        json!([source]),
        None,
        None,
    );
    add(
        paths::OIDC_START,
        "get",
        "Start sign-in at the identity provider",
        json!([
            source,
            query("post_auth_redirect_uri", false),
            query("callback_routing_key", false)
        ]),
        None,
        Some("307"),
    );
    add(
        paths::OIDC_CALLBACK,
        "get",
        "Complete sign-in and redirect to the client",
        callback.clone(),
        None,
        Some("302"),
    );
    add(
        paths::OIDC_CALLBACK,
        "post",
        "Exchange the authorization code for a token set",
        callback,
        None,
        None,
    );
    add(
        paths::OIDC_REFRESH,
        "post",
        "Refresh a token set",
        json!([source]),
        Some(body(
            "refresh_token",
            json!({"refresh_token":string,"post_auth_redirect_uri":string,"id_token":string,"current_metadata_snapshot":{"type":"object"}}),
        )),
        None,
    );
    add(
        paths::OIDC_METADATA_REDEEM,
        "post",
        "Redeem pending authentication metadata",
        json!([source]),
        Some(body(
            "metadata_redemption_id",
            json!({"metadata_redemption_id":string}),
        )),
        None,
    );
    add(
        paths::OIDC_USER_INFO,
        "post",
        "Verify tokens and bind the Amagi account",
        json!([source]),
        Some(body(
            "id_token",
            json!({"id_token":string,"spoke":{"type":"object","required":["clientApp","installationId"],"properties":{"clientApp":{"enum":["amagi-extension","amagi-dashboard"]},"installationId":{"type":"string","format":"uuid"},"displayAlias":{"type":["string","null"]}}}}),
        )),
        None,
    );
}
