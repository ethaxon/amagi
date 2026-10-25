use axum::http::HeaderMap;
use sfv::{Item, List, ListEntry, Parser};

pub(super) fn from_headers(headers: &HeaderMap) -> (Option<String>, Option<String>) {
    let value = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    let ua = value("user-agent").unwrap_or("").to_ascii_lowercase();
    let platform = value("sec-ch-ua-platform")
        .and_then(|v| Parser::new(v).parse::<Item>().ok())
        .and_then(|item| {
            item.bare_item
                .as_string()
                .and_then(|s| platform(s.as_str()))
        });
    let brands = value("sec-ch-ua")
        .and_then(|v| Parser::new(v).parse::<List>().ok())
        .unwrap_or_default();
    let known_brands = [
        ("Microsoft Edge", "edge"),
        ("Opera", "opera"),
        ("Brave", "brave"),
        ("Vivaldi", "vivaldi"),
        ("Google Chrome", "chrome"),
        ("Chromium", "chromium"),
    ];
    let matches_brand = |brand: &str| {
        brands.iter().any(|entry| {
            let ListEntry::Item(item) = entry else {
                return false;
            };
            item.bare_item
                .as_string()
                .is_some_and(|s| s.as_str().eq_ignore_ascii_case(brand))
        })
    };
    let browser = known_brands
        .into_iter()
        .find(|(brand, _)| matches_brand(brand))
        .map(|(_, family)| family)
        .or_else(|| {
            let ua_tokens = [
                ("firefox", "firefox"),
                ("fxios", "firefox"),
                ("edg/", "edge"),
                ("edge/", "edge"),
                ("edga/", "edge"),
                ("edgios/", "edge"),
                ("opr/", "opera"),
                ("opios", "opera"),
                ("chromium", "chromium"),
                ("chrome", "chrome"),
                ("crios", "chrome"),
                ("safari", "safari"),
            ];
            ua_tokens
                .into_iter()
                .find(|(token, _)| ua.contains(token))
                .map(|(_, family)| family)
        });
    (
        platform.or_else(|| self::platform(&ua)).map(String::from),
        browser.map(String::from),
    )
}

fn platform(raw: &str) -> Option<&'static str> {
    let raw = raw.to_ascii_lowercase();
    [
        "iphone",
        "ipad",
        "ipod",
        "ios",
        "android",
        "cros",
        "chrome os",
        "mac",
        "win",
        "linux",
    ]
    .into_iter()
    .find(|token| raw.contains(token))
    .map(|token| match token {
        "iphone" | "ipad" | "ipod" | "ios" => "ios",
        "cros" | "chrome os" => "chromeos",
        "mac" => "macos",
        "win" => "windows",
        p => p,
    })
}

pub(super) fn suggested_spoke_name(platform: Option<&str>, browser: Option<&str>) -> String {
    let labels = [platform, browser]
        .into_iter()
        .flatten()
        .map(|value| match value {
            "android" => "Android",
            "chromeos" => "ChromeOS",
            "ios" => "iOS",
            "linux" => "Linux",
            "macos" => "macOS",
            "windows" => "Windows",
            "chrome" => "Chrome",
            "chromium" => "Chromium",
            "edge" => "Edge",
            "firefox" => "Firefox",
            "opera" => "Opera",
            "safari" => "Safari",
            "brave" => "Brave",
            "vivaldi" => "Vivaldi",
            value => value,
        })
        .collect::<Vec<_>>();
    if labels.is_empty() {
        "Amagi".to_owned()
    } else {
        labels.join(" · ")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn prefers_known_brands_independently_of_platform_and_brand_order() {
        let mut headers = HeaderMap::new();
        headers.insert(
            "sec-ch-ua",
            r#""Not;A Brand";v="9", "Chromium";v="123", "Microsoft Edge";v="123""#
                .parse()
                .unwrap(),
        );
        headers.insert(
            "user-agent",
            "Mozilla/5.0 (iPhone; CPU iPhone OS like Mac OS X)"
                .parse()
                .unwrap(),
        );
        assert_eq!(
            from_headers(&headers),
            (Some("ios".into()), Some("edge".into()))
        );
        headers.insert("sec-ch-ua-platform", r#""Windows""#.parse().unwrap());
        headers.insert("sec-ch-ua", "malformed;".parse().unwrap());
        headers.insert("user-agent", "Android; Linux Firefox/124".parse().unwrap());
        assert_eq!(
            from_headers(&headers),
            (Some("windows".into()), Some("firefox".into()))
        );
    }
}
