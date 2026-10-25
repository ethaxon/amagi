use std::sync::Mutex;

use super::*;

#[test]
fn blocks_special_use_ipv4_and_ipv6_with_mapped_addresses_checked_as_ipv4() {
    for address in [
        "0.12.34.56",
        "10.0.0.1",
        "100.64.0.1",
        "100.127.255.255",
        "127.0.0.2",
        "169.254.169.254",
        "172.16.0.0",
        "172.31.255.255",
        "192.0.0.9",
        "192.0.2.1",
        "192.88.99.1",
        "192.168.0.1",
        "198.18.0.1",
        "198.19.255.255",
        "198.51.100.1",
        "203.0.113.1",
        "224.0.0.1",
        "240.0.0.1",
        "255.255.255.255",
        "::",
        "::1",
        "::127.0.0.1",
        "::ffff:127.0.0.1",
        "::ffff:100.64.0.1",
        "::ffff:192.168.1.1",
        "64:ff9b::a00:1",
        "100::1",
        "2001:db8::1234",
        "2001::ffff",
        "2002:a00:100::1",
        "3fff::1",
        "fc00::1",
        "fd00::1",
        "fe80::1",
        "fec0::1",
        "ff02::1",
    ] {
        assert!(!is_global(address.parse().unwrap()), "{address}");
    }
    for address in [
        "8.8.8.8",
        "100.63.255.255",
        "100.128.0.0",
        "172.15.255.255",
        "172.32.0.0",
        "2606:4700::1111",
        "::ffff:8.8.8.8",
    ] {
        assert!(is_global(address.parse().unwrap()), "{address}");
    }
}

#[test]
fn validates_all_addresses_before_pinning() {
    let public = "8.8.8.8:443".parse().unwrap();
    let public_v6 = "[2606:4700::1111]:443".parse().unwrap();
    let private = "[::ffff:127.0.0.1]:443".parse().unwrap();
    assert_eq!(
        validate_addresses([public, public_v6].into_iter()),
        Ok(public)
    );
    for addresses in [[public, private], [private, public_v6]] {
        assert_eq!(
            validate_addresses(addresses.into_iter()),
            Err(EnrichmentFetchError::UrlBlocked)
        );
    }
    assert_eq!(
        validate_addresses(std::iter::empty()),
        Err(EnrichmentFetchError::FetchFailed)
    );
}

#[tokio::test]
async fn production_fetcher_blocks_loopback_without_sending_a_request() {
    for url in [
        "http://localhost",
        "http://127.0.0.1",
        "http://[::ffff:127.0.0.1]",
    ] {
        assert!(matches!(
            ReqwestEnrichmentFetcher
                .fetch(Url::parse(url).unwrap(), FetchKind::Html)
                .await,
            Err(EnrichmentFetchError::UrlBlocked)
        ));
    }
}

#[test]
fn rejects_non_http_ports_and_userinfo() {
    let base = Url::parse("https://example.test/page").unwrap();
    for reference in [
        "file:///etc/hosts",
        "ftp://example.test",
        "data:text/plain,hello",
        "javascript:void(0)",
        "gopher://example.test",
        "http://example.test:8080",
        "https://example.test:0",
        "https://user:pass@example.test",
        "//user@example.test",
        "https://@example.test",
        "//@example.test",
        r"\\@example.test",
        "//user\t@example.test",
        "http://127.1",
        "http://[::1]",
        "http://2130706433",
    ] {
        assert_eq!(
            resolve_reference(&base, reference),
            Err(EnrichmentFetchError::UrlBlocked),
            "{reference}"
        );
    }
    for reference in [
        "http://example.test",
        "https://example.test",
        "http://example.test:443",
        "https://example.test:80",
        "/path/@username",
    ] {
        assert!(resolve_reference(&base, reference).is_ok(), "{reference}");
    }
}

#[test]
fn revalidates_redirect_targets_and_allows_only_three_hops() {
    let base = Url::parse("https://example.test/one/page").unwrap();
    for redirect_count in 0..3 {
        let relative = header::HeaderValue::from_static("../next#fragment");
        assert_eq!(
            redirect_target(&base, Some(&relative), redirect_count)
                .unwrap()
                .as_str(),
            "https://example.test/next"
        );
        for target in [
            "//169.254.169.254",
            "http://[fc00::1]",
            "file:///a",
            "https://user@site.test",
            "//site.test:8080",
        ] {
            let location = header::HeaderValue::from_static(target);
            assert_eq!(
                redirect_target(&base, Some(&location), redirect_count),
                Err(EnrichmentFetchError::UrlBlocked)
            );
        }
    }
    let relative = header::HeaderValue::from_static("../next");
    assert_eq!(
        redirect_target(&base, Some(&relative), 3),
        Err(EnrichmentFetchError::FetchFailed)
    );
    assert_eq!(
        redirect_target(&base, None, 0),
        Err(EnrichmentFetchError::FetchFailed)
    );
}

#[test]
fn caps_the_html_prefix_and_rejects_oversized_favicons() {
    let mut html = Vec::new();
    let prefix = b"<head><title>Prefix</title></head><body>";
    assert_eq!(
        append_bounded(&mut html, prefix, FetchKind::Html),
        Ok(false)
    );
    assert_eq!(
        append_bounded(&mut html, &vec![b'x'; BYTE_LIMIT], FetchKind::Html),
        Ok(true)
    );
    assert_eq!(html.len(), BYTE_LIMIT);
    let url = Url::parse("https://example.test/").unwrap();
    assert_eq!(
        parse_head(&html, &url, false).title.as_deref(),
        Some("Prefix")
    );

    let mut icon = vec![0; BYTE_LIMIT - 1];
    assert_eq!(
        append_bounded(&mut icon, &[1], FetchKind::Favicon),
        Ok(false)
    );
    assert_eq!(
        append_bounded(&mut icon, &[2], FetchKind::Favicon),
        Err(EnrichmentFetchError::TooLarge)
    );
    assert_eq!(icon.len(), BYTE_LIMIT);
}

#[test]
fn accepts_only_the_six_raster_types_with_matching_signatures() {
    for (mime, bytes) in [
        ("image/png", &b"\x89PNG\r\n\x1a\n"[..]),
        ("image/x-icon", &b"\0\0\x01\0\x01\0"[..]),
        ("image/vnd.microsoft.icon", &b"\0\0\x01\0\x01\0"[..]),
        ("image/webp", &b"RIFF\0\0\0\0WEBP"[..]),
        ("image/gif", &b"GIF87a"[..]),
        ("image/gif", &b"GIF89a"[..]),
        ("image/jpeg", &b"\xff\xd8\xff\xe0"[..]),
    ] {
        assert!(accepts_mime(FetchKind::Favicon, mime));
        assert!(image_matches_mime(mime, bytes));
        assert!(!image_matches_mime(mime, b"<html>"));
        assert!(!image_matches_mime(mime, b"<svg>"));
        assert!(!image_matches_mime(mime, b""));
    }
    assert!(!accepts_mime(FetchKind::Favicon, "image/svg+xml"));
    assert!(!accepts_mime(
        FetchKind::Favicon,
        "application/octet-stream"
    ));
    assert!(!accepts_mime(FetchKind::Html, "text/plain"));
    assert!(accepts_mime(FetchKind::Html, "application/xhtml+xml"));
    assert!(!image_matches_mime("image/x-icon", b"\0\0\x01\0\0\0"));
}

#[test]
fn extracts_head_only_and_prioritizes_standard_metadata_and_icon_candidates() {
    let url = Url::parse("https://example.test/articles/page").unwrap();
    let page = parse_head(
        br#"
        <head>
          <meta property="og:title" content="Fallback title">
          <meta property="og:description" content="Fallback description">
          <title> Main
            title &amp; source </title>
          <meta name="DESCRIPTION" content="  Main description  ">
          <link rel="canonical" href="javascript:void(0)">
          <link rel="CANONICAL" href="../canonical?q=1">
          <link rel="apple-touch-icon" href="/touch.png">
          <link rel="shortcut ICON" href="../small.ico">
          <link rel="icon" href="/vector.SVG?v=1">
          <link rel="icon" href="/unknown" type="image/svg+xml">
          <link rel="icon" href="//127.0.0.1/sensitive">
          <link rel="icon" href="/small.ico">
        </head>
        <body><link rel="icon" href="/body.png"><title>Body title</title></body>
    "#,
        &url,
        true,
    );
    assert_eq!(page.title.as_deref(), Some("Main title & source"));
    assert_eq!(page.description.as_deref(), Some("Main description"));
    assert_eq!(
        page.canonical_url.as_deref(),
        Some("https://example.test/canonical?q=1")
    );
    assert_eq!(
        page.icons,
        [
            "../small.ico",
            "/vector.SVG?v=1",
            "//127.0.0.1/sensitive",
            "/small.ico",
            "/touch.png",
            "/favicon.ico"
        ]
    );
}

#[test]
fn falls_back_to_open_graph_and_enforces_character_limits() {
    let url = Url::parse("https://example.test/").unwrap();
    let html = format!(
        r#"<head><title> </title><meta name="description" content=" ">
        <meta property="og:title" content="{}"><meta property="og:description" content="{}">
        <link rel="canonical" href="/{}"></head><body><meta name="description" content="Body"></body>"#,
        "界".repeat(241),
        "界".repeat(1001),
        "a".repeat(2048)
    );
    let page = parse_head(html.as_bytes(), &url, false);
    assert_eq!(page.title.unwrap().chars().count(), 240);
    assert_eq!(page.description.unwrap().chars().count(), 1000);
    assert!(page.canonical_url.is_none());
    assert!(page.icons.is_empty());
    let empty = parse_head(
        b"<head></head><body><title>Body</title></body>",
        &url,
        false,
    );
    assert!(empty.title.is_none());
}

#[derive(Debug, Default)]
struct FaviconFetcher {
    calls: Mutex<Vec<(String, FetchKind)>>,
}

impl EnrichmentFetcher for FaviconFetcher {
    fn fetch(&self, url: Url, kind: FetchKind) -> EnrichmentFetchFuture<'_> {
        self.calls.lock().unwrap().push((url.path().into(), kind));
        Box::pin(async move {
            let (mime, bytes) = match (kind, url.path()) {
                (FetchKind::Html, "/bad") => (
                    "text/html",
                    &br#"<title>Page</title><link rel="icon" href="/vector">"#[..],
                ),
                (FetchKind::Html, _) => (
                    "text/html",
                    &br#"<title>Page</title><link rel="icon" href="/skip.SVG?query">
                     <link rel="icon" href="//127.0.0.1/private"><link rel="icon" href="/vector">
                     <link rel="icon" href="good">"#[..],
                ),
                (FetchKind::Favicon, "/vector") => ("image/svg+xml", &b"<svg />"[..]),
                (FetchKind::Favicon, "/good") => {
                    ("Image/PNG; example=1", &b"\x89PNG\r\n\x1a\n"[..])
                }
                _ => return Err(EnrichmentFetchError::FetchFailed),
            };
            Ok(EnrichmentResource {
                final_url: url,
                content_type: mime.into(),
                bytes: bytes.to_vec(),
            })
        })
    }
}

#[tokio::test]
async fn skips_invalid_icons_and_returns_a_partial_success_if_all_candidates_fail() {
    let fetcher = FaviconFetcher::default();
    let page = fetch_page(&fetcher, "https://example.test/page", true)
        .await
        .unwrap();
    assert_eq!(page.favicon.unwrap().content_type, "image/png");
    assert!(page.favicon_error.is_none());
    let page = fetch_page(&fetcher, "https://example.test/bad", true)
        .await
        .unwrap();
    assert_eq!(page.page_title.as_deref(), Some("Page"));
    assert!(page.favicon.is_none());
    assert_eq!(
        page.favicon_error.as_deref(),
        Some("unsupported_content_type")
    );
    let page = fetch_page(&fetcher, "https://example.test/page", false)
        .await
        .unwrap();
    assert!(page.favicon.is_none());
    assert!(page.favicon_error.is_none());
    assert_eq!(
        *fetcher.calls.lock().unwrap(),
        [
            ("/page".into(), FetchKind::Html),
            ("/vector".into(), FetchKind::Favicon),
            ("/good".into(), FetchKind::Favicon),
            ("/bad".into(), FetchKind::Html),
            ("/vector".into(), FetchKind::Favicon),
            ("/favicon.ico".into(), FetchKind::Favicon),
            ("/page".into(), FetchKind::Html),
        ]
    );
}
