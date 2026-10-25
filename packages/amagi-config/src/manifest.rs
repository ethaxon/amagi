use crate::{ApiServerConfig, ConfigError, ConfigResult};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ipnet::IpNet;
use regex::Regex;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use url::{Host, Url};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum HttpScheme {
    Http,
    Https,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum WebOriginRule {
    Exact {
        value: String,
    },
    ExactArray {
        value: Vec<String>,
    },
    Regex {
        value: String,
    },
    Local {
        #[serde(default)]
        schemes: Vec<HttpScheme>,
    },
    Cidr {
        value: String,
        #[serde(default)]
        schemes: Vec<HttpScheme>,
    },
    // A struct variant makes Serde reject misspelled constraints on an unrestricted rule.
    Any {},
}
pub type CorsOriginRule = WebOriginRule;
pub type WebAuthnOriginRule = WebOriginRule;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum ScopedMatcher {
    Exact { value: String },
    ExactArray { value: Vec<String> },
    Regex { value: String },
    // A struct variant makes Serde reject misspelled constraints on an unrestricted rule.
    Any {},
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct NamedCorsOriginRule {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(flatten)]
    pub rule: CorsOriginRule,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct NamedWebAuthnOriginRule {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(flatten)]
    pub rule: WebAuthnOriginRule,
}
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct NativeWebViewConfig {
    pub origins: Vec<CorsOriginRule>,
}
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct NativeWebCredentialsConfig {
    pub origins: Vec<WebOriginRule>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum ClientManifestConfig {
    WebApp {
        origins: Vec<WebOriginRule>,
    },
    ChromeExtension {
        id: ScopedMatcher,
    },
    MozExtension {
        extension_id: Option<ScopedMatcher>,
        webauthn_origin_hash: Option<ScopedMatcher>,
        internal_uuid: Option<ScopedMatcher>,
    },
    AndroidApp {
        package_name: Option<ScopedMatcher>,
        apk_key_hash: Option<ScopedMatcher>,
        #[serde(default)]
        webview: NativeWebViewConfig,
        #[serde(default)]
        webcredentials: NativeWebCredentialsConfig,
    },
    IosApp {
        bundle_id: Option<ScopedMatcher>,
        team_id: Option<String>,
        #[serde(default)]
        webview: NativeWebViewConfig,
        #[serde(default)]
        webcredentials: NativeWebCredentialsConfig,
    },
}
fn invalid(message: impl Into<String>) -> ConfigError {
    ConfigError::Invalid {
        message: message.into(),
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Domain {
    Web,
    Https,
    WebView,
    Cors,
    Auth,
}
#[derive(Debug, Clone, Copy)]
enum Identifier {
    Chrome,
    MozHash,
    Uuid,
    Apk,
    Package,
    Bundle,
    Gecko,
}
impl Identifier {
    fn valid(self, v: &str) -> bool {
        let hex = |c: u8| c.is_ascii_hexdigit() && !c.is_ascii_uppercase();
        match self {
            Self::Chrome => v.len() == 32 && v.bytes().all(|c| (b'a'..=b'p').contains(&c)),
            Self::Uuid => {
                v.len() == 36
                    && v.bytes().enumerate().all(|(i, c)| {
                        if [8, 13, 18, 23].contains(&i) {
                            c == b'-'
                        } else {
                            hex(c)
                        }
                    })
            }
            Self::MozHash => v.len() == 64 && v.bytes().all(|c| (b'a'..=b'p').contains(&c)),
            Self::Apk => v.len() == 43 && URL_SAFE_NO_PAD.decode(v).is_ok_and(|b| b.len() == 32),
            Self::Package => {
                v.contains('.')
                    && v.split('.').all(|segment| {
                        segment
                            .as_bytes()
                            .first()
                            .is_some_and(u8::is_ascii_alphabetic)
                            && segment
                                .bytes()
                                .all(|c| c.is_ascii_alphanumeric() || c == b'_')
                    })
            }
            Self::Bundle => {
                v.contains('.')
                    && v.split('.').all(|segment| {
                        !segment.is_empty()
                            && segment
                                .bytes()
                                .all(|c| c.is_ascii_alphanumeric() || c == b'-')
                    })
            }
            Self::Gecko => {
                v.strip_prefix('{')
                    .and_then(|s| s.strip_suffix('}'))
                    .is_some_and(|s| Self::Uuid.valid(s))
                    || v.split_once('@').is_some_and(|(a, b)| {
                        !a.is_empty()
                            && !b.is_empty()
                            && a.bytes()
                                .chain(b.bytes())
                                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
                    })
            }
        }
    }
}
fn parse(raw: &str, domain: Domain) -> Option<(Url, String)> {
    if raw
        .bytes()
        .any(|c| c.is_ascii_control() || c.is_ascii_whitespace())
    {
        return None;
    }
    if domain == Domain::Auth
        && (raw
            .strip_prefix("android:apk-key-hash:")
            .is_some_and(|v| Identifier::Apk.valid(v))
            || raw
                .strip_prefix("ios:bundle-id:")
                .is_some_and(|v| Identifier::Bundle.valid(v)))
    {
        return Some((Url::parse(raw).ok()?, raw.into()));
    }
    let (scheme, authority) = raw.split_once("://")?;
    if authority.is_empty() || authority.contains(['/', '?', '#', '@', '*', '\\', '%']) {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if !scheme.eq_ignore_ascii_case(url.scheme()) {
        return None;
    }
    let host = url.host_str()?;
    let normalized = match url.scheme() {
        "https" => url.origin().ascii_serialization(),
        "http" if domain != Domain::Https => url.origin().ascii_serialization(),
        "chrome-extension" | "moz-extension" if matches!(domain, Domain::Cors | Domain::Auth) => {
            if !(if url.scheme() == "chrome-extension" {
                Identifier::Chrome.valid(authority)
            } else {
                Identifier::MozHash.valid(authority) || Identifier::Uuid.valid(authority)
            }) {
                return None;
            }
            format!("{}://{}", url.scheme(), host)
        }
        "app" | "capacitor" | "ionic" | "tauri"
            if matches!(domain, Domain::WebView | Domain::Cors) =>
        {
            url.to_string()
        }
        _ => return None,
    };
    Some((url, normalized))
}
pub(crate) fn parse_auth(raw: &str) -> Option<(Url, String)> {
    parse(raw, Domain::Auth)
}
#[derive(Clone, Debug)]
enum Pattern {
    Exact(Vec<String>),
    Regex(Regex),
    Any,
    Local(Vec<HttpScheme>),
    Cidr(IpNet, Vec<HttpScheme>),
}
impl Pattern {
    fn regex(v: &str) -> ConfigResult<Self> {
        if v.is_empty() {
            return Err(invalid("empty origin or identifier regex"));
        }
        Regex::new(v).map_err(|error| invalid(error.to_string()))?;
        Regex::new(&format!(r"\A(?:{v})\z"))
            .map(Self::Regex)
            .map_err(|e| invalid(e.to_string()))
    }
    fn any() -> Self {
        static WARN_ONCE: std::sync::Once = std::sync::Once::new();
        WARN_ONCE.call_once(|| {
            tracing::warn!("Client or origin rules using 'any' permit every structurally valid value in their scope");
        });
        Self::Any
    }
    fn matches(&self, v: &str, url: &Url) -> bool {
        match self {
            Self::Exact(xs) => xs.iter().any(|x| x == v),
            Self::Regex(r) => r.is_match(v),
            Self::Any => true,
            Self::Local(s) | Self::Cidr(_, s) => {
                let scheme = match url.scheme() {
                    "http" => HttpScheme::Http,
                    "https" => HttpScheme::Https,
                    _ => return false,
                };
                s.contains(&scheme)
                    && match self {
                        Self::Local(_) => {
                            matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
                        }
                        Self::Cidr(net, _) => match url.host() {
                            Some(Host::Ipv4(ip)) => net.contains(&std::net::IpAddr::V4(ip)),
                            Some(Host::Ipv6(ip)) => net.contains(&std::net::IpAddr::V6(ip)),
                            _ => false,
                        },
                        _ => false,
                    }
            }
        }
    }
}
fn exact(values: &[String], normalize: impl Fn(&str) -> Option<String>) -> ConfigResult<Pattern> {
    if values.is_empty() {
        return Err(invalid("exact_array must be non-empty"));
    }
    values
        .iter()
        .map(|s| normalize(s).ok_or_else(|| invalid(format!("invalid origin or identifier: {s}"))))
        .collect::<Result<_, _>>()
        .map(Pattern::Exact)
}
impl WebOriginRule {
    fn compile(&self, d: Domain) -> ConfigResult<Pattern> {
        let norm = |s: &str| parse(s, d).map(|(_, v)| v);
        Ok(match self {
            Self::Exact { value } => exact(std::slice::from_ref(value), norm)?,
            Self::ExactArray { value } => exact(value, norm)?,
            Self::Regex { value } => Pattern::regex(value)?,
            Self::Any {} => Pattern::any(),
            Self::Local { schemes } | Self::Cidr { schemes, .. } => {
                if d == Domain::Https && schemes.contains(&HttpScheme::Http) {
                    return Err(invalid("webcredentials requires HTTPS"));
                }
                let mut s = schemes.clone();
                if s.is_empty() {
                    s.push(HttpScheme::Https);
                    if matches!(self, Self::Local { .. }) && d != Domain::Https {
                        s.push(HttpScheme::Http)
                    }
                }
                match self {
                    Self::Cidr { value, .. } => Pattern::Cidr(
                        value.parse().map_err(|_| invalid("invalid origin CIDR"))?,
                        s,
                    ),
                    _ => Pattern::Local(s),
                }
            }
        })
    }
}
#[derive(Clone, Debug)]
struct IdRule(Identifier, Pattern);
impl IdRule {
    fn new(id: Identifier, m: &ScopedMatcher) -> ConfigResult<Self> {
        let norm = |s: &str| id.valid(s).then(|| s.to_string());
        Ok(Self(
            id,
            match m {
                ScopedMatcher::Exact { value } => exact(std::slice::from_ref(value), norm)?,
                ScopedMatcher::ExactArray { value } => exact(value, norm)?,
                ScopedMatcher::Regex { value } => Pattern::regex(value)?,
                ScopedMatcher::Any {} => Pattern::any(),
            },
        ))
    }
    fn matches(&self, v: &str, u: &Url) -> bool {
        self.0.valid(v) && self.1.matches(v, u)
    }
}
#[derive(Clone, Debug, Default)]
struct CompiledOriginPolicy {
    origins: Vec<(Domain, Pattern)>,
    ids: Vec<(&'static str, IdRule)>,
    android_credentials: Vec<(IdRule, std::ops::Range<usize>)>,
    firefox: Vec<(Option<IdRule>, Option<IdRule>)>,
}
#[derive(Clone, Debug)]
pub struct CompiledCorsPolicy(CompiledOriginPolicy);
impl CompiledCorsPolicy {
    pub fn allows(&self, origin: &str) -> bool {
        self.0.allows(origin)
    }
}

#[derive(Clone, Debug)]
pub struct CompiledWebAuthnPolicy(CompiledOriginPolicy);
impl CompiledWebAuthnPolicy {
    pub fn allows(&self, origin: &str) -> bool {
        self.0.allows(origin)
    }
}
impl CompiledOriginPolicy {
    pub fn allows(&self, raw: &str) -> bool {
        self.origins
            .iter()
            .any(|(d, p)| parse(raw, *d).is_some_and(|(u, v)| p.matches(&v, &u)))
            || parse_auth(raw).is_some_and(|(u, v)| {
                self.ids
                    .iter()
                    .any(|(prefix, id)| v.strip_prefix(prefix).is_some_and(|s| id.matches(s, &u)))
                    || self.firefox.iter().any(|(uuid, hash)| {
                        u.scheme() == "moz-extension"
                            && [uuid, hash]
                                .into_iter()
                                .flatten()
                                .any(|id| id.matches(u.host_str().unwrap_or_default(), &u))
                    })
            })
    }
    fn add(&mut self, d: Domain, rules: &[WebOriginRule]) -> ConfigResult<()> {
        for r in rules {
            self.origins.push((d, r.compile(d)?))
        }
        Ok(())
    }
    fn client(&mut self, c: &ClientManifestConfig, auth: bool) -> ConfigResult<()> {
        use ClientManifestConfig::*;
        let opt =
            |kind, m: &Option<ScopedMatcher>| m.as_ref().map(|r| IdRule::new(kind, r)).transpose();
        match c {
            WebApp { origins } => {
                if origins.is_empty() {
                    return Err(invalid("web_app.origins is empty"));
                }
                self.add(Domain::Web, origins)?
            }
            ChromeExtension { id } => self
                .ids
                .push(("chrome-extension://", IdRule::new(Identifier::Chrome, id)?)),
            MozExtension {
                extension_id,
                webauthn_origin_hash,
                internal_uuid,
            } => {
                opt(Identifier::Gecko, extension_id)?;
                let uuid = opt(Identifier::Uuid, internal_uuid)?;
                let hash = opt(Identifier::MozHash, webauthn_origin_hash)?;
                if uuid.is_none() && hash.is_none() {
                    return Err(invalid(
                        "moz_extension requires internal_uuid or webauthn_origin_hash",
                    ));
                }
                if auth {
                    self.firefox.push((uuid, hash))
                } else if let Some(id) = uuid {
                    self.ids.push(("moz-extension://", id))
                }
            }
            AndroidApp {
                webview,
                webcredentials,
                ..
            }
            | IosApp {
                webview,
                webcredentials,
                ..
            } => {
                let first_origin = self.origins.len();
                if auth {
                    self.add(Domain::Https, &webcredentials.origins)?
                } else {
                    self.add(Domain::WebView, &webview.origins)?
                }
                match c {
                    AndroidApp {
                        package_name,
                        apk_key_hash,
                        ..
                    } => {
                        opt(Identifier::Package, package_name)?;
                        if let Some(id) = opt(Identifier::Apk, apk_key_hash)?
                            && auth
                        {
                            self.android_credentials
                                .push((id.clone(), first_origin..self.origins.len()));
                            self.ids.push(("android:apk-key-hash:", id))
                        }
                    }
                    IosApp {
                        bundle_id, team_id, ..
                    } => {
                        opt(Identifier::Bundle, bundle_id)?;
                        if team_id.as_ref().is_some_and(|v| {
                            v.len() != 10
                                || !v
                                    .bytes()
                                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
                        }) {
                            return Err(invalid("invalid iOS team_id"));
                        }
                    }
                    _ => unreachable!(),
                }
            }
        }
        Ok(())
    }
}
impl CompiledWebAuthnPolicy {
    pub fn firefox_pair(&self, start: &str, end: &str) -> bool {
        let (Some((a, _)), Some((b, v))) = (parse_auth(start), parse_auth(end)) else {
            return false;
        };
        a.scheme() == "moz-extension"
            && b.scheme() == "moz-extension"
            && (self
                .0
                .origins
                .iter()
                .any(|(d, p)| *d == Domain::Auth && p.matches(&v, &b))
                || self.0.firefox.iter().any(|(uuid, hash)| {
                    [uuid, hash]
                        .into_iter()
                        .flatten()
                        .any(|id| id.matches(a.host_str().unwrap_or_default(), &a))
                        && hash
                            .as_ref()
                            .is_some_and(|id| id.matches(b.host_str().unwrap_or_default(), &b))
                }))
    }
    pub fn android_pair(&self, start: &str, signed: &str) -> bool {
        let Some((origin, normalized)) = parse(start, Domain::Https) else {
            return false;
        };
        let Some((native, _)) = parse_auth(signed) else {
            return false;
        };
        let Some(hash) = signed.strip_prefix("android:apk-key-hash:") else {
            return false;
        };
        self.0.android_credentials.iter().any(|(id, rules)| {
            id.matches(hash, &native)
                && self.0.origins[rules.clone()]
                    .iter()
                    .any(|(_, rule)| rule.matches(&normalized, &origin))
        })
    }
    pub fn webcredentials(&self, v: &str) -> bool {
        self.0.origins.iter().any(|(d, p)| {
            *d == Domain::Https && parse(v, *d).is_some_and(|(u, s)| p.matches(&s, &u))
        })
    }
}
impl ApiServerConfig {
    pub(crate) fn validate_clients(&self) -> ConfigResult<()> {
        for (k, c) in &self.clients {
            if k.trim().is_empty() {
                return Err(invalid("empty client key"));
            }
            for auth in [false, true] {
                CompiledOriginPolicy::default()
                    .client(c, auth)
                    .map_err(|e| invalid(format!("clients.{k}: {e}")))?
            }
        }
        Ok(())
    }
    fn projection(&self, keys: &[String], auth: bool) -> ConfigResult<CompiledOriginPolicy> {
        let mut p = CompiledOriginPolicy::default();
        for k in keys {
            p.client(
                self.clients
                    .get(k)
                    .ok_or_else(|| invalid(format!("unknown client: {k}")))?,
                auth,
            )?
        }
        Ok(p)
    }
    pub fn compile_cors_policy(&self) -> ConfigResult<CompiledCorsPolicy> {
        let mut p = self.projection(&self.cors.allow_clients, false)?;
        for r in &self.cors.additional_origins {
            p.add(Domain::Cors, std::slice::from_ref(&r.rule))?
        }
        Ok(CompiledCorsPolicy(p))
    }
    pub fn compile_webauthn_policy(&self) -> ConfigResult<CompiledWebAuthnPolicy> {
        let w = &self.vault.webauthn;
        let mut p = self.projection(&w.allow_clients, true)?;
        p.add(
            Domain::Web,
            &[WebOriginRule::Exact {
                value: w.rp_origin.clone(),
            }],
        )?;
        for r in &w.additional_origins {
            p.add(Domain::Auth, std::slice::from_ref(&r.rule))?
        }
        Ok(CompiledWebAuthnPolicy(p))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn native_webviews_and_webcredentials_have_independent_scopes() {
        let mut config=ApiServerConfig{clients:serde_json::from_value(
            json!({"ios":{"type":"ios_app","bundle_id":{"type":"exact","value":"com.example.app"},
                "webview":{"origins":[{"type":"exact","value":"app://localhost"}]},
                "webcredentials":{"origins":[{"type":"regex","value":"https?://login[.]example"}]}
            }}),
        )
        .unwrap(),..Default::default()};
        config.cors.allow_clients.push("ios".into());
        config.vault.webauthn.allow_clients.push("ios".into());
        let cors = config.compile_cors_policy().unwrap();
        let auth = config.compile_webauthn_policy().unwrap();
        for (origin, cors_expected, auth_expected) in [
            ("app://localhost", true, false),
            ("https://login.example", false, true),
            ("http://login.example", false, false),
            ("ios:bundle-id:com.example.app", false, false),
            ("https://login.example.evil", false, false),
        ] {
            assert_eq!(cors.allows(origin), cors_expected);
            assert_eq!(auth.allows(origin), auth_expected)
        }
    }

    #[test]
    fn networks_and_regexes_respect_the_structural_origin_boundary() {
        let mut config = ApiServerConfig::default();
        config.cors.additional_origins = serde_json::from_value(json!([
            {"type":"cidr","value":"2001:db8::/32"},{"type":"local","schemes":["http"]},
            {"type":"regex","value":"capacitor://localhost"}]))
        .unwrap();
        let policy = config.compile_cors_policy().unwrap();
        for origin in [
            "https://[2001:db8::1]:8888",
            "http://[::1]:1234",
            "capacitor://localhost",
        ] {
            assert!(policy.allows(origin))
        }
        for origin in [
            "http://[2001:db8::1]",
            "https://[::1]",
            "https://[2001:db9::1]",
            "capacitor://localhost.evil",
            "http:localhost://x",
        ] {
            assert!(!policy.allows(origin))
        }
        config.cors.additional_origins =
            serde_json::from_value(json!([{"name":"all","type":"any"}])).unwrap();
        let policy = config.compile_cors_policy().unwrap();
        for origin in [
            "null",
            "file://localhost",
            "android:apk-key-hash:invalid",
            "chrome-extension://invalid",
            "https://allowed.example/path",
            "data://host",
            "https://user@host",
        ] {
            assert!(!policy.allows(origin))
        }
    }

    #[test]
    fn invalid_unreferenced_clients_and_unknown_references_fail_loading() {
        for input in [
            json!({"cors":{"allow_clients":["missing"]}}),
            json!({"vault":{"webauthn":{"allow_clients":["missing"]}}}),
            json!({"clients":{"invalid":{"type":"android_app","apk_key_hash":{"type":"exact","value":"bad"}}}}),
            json!({"clients":{"invalid":{"type":"ios_app","webcredentials":{"origins":[{"type":"exact","value":"http://localhost"}]}}}}),
            json!({"clients":{"invalid":{"type":"web_app","origins":[{"type":"cidr","value":"invalid"}]}}}),
            json!({"clients":{"invalid":{"type":"web_app","origins":[{"type":"regex","value":"["}]}}}),
            json!({"clients":{"invalid":{"type":"chrome_extension","id":{"type":"exact_array","value":[]}}}}),
            json!({"cors":{"allowed_origins":[]}}),
            json!({"cors":{"additional_origins":[{"type":"any","value":"ignored"}]}}),
            json!({"vault":{"allow_extension_origins":true}}),
        ] {
            assert!(
                ApiServerConfig::from_figment(
                    figment::Figment::new().merge(figment::providers::Serialized::defaults(&input))
                )
                .is_err(),
                "{input}"
            );
        }
    }
}
