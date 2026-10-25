use std::{
    collections::HashSet,
    future::Future,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    pin::Pin,
    sync::{Arc, LazyLock},
    time::Duration,
};

use reqwest::{Client, StatusCode, dns, header, redirect, retry};
use scraper::{Html, Selector};
use snafu::Snafu;
use tokio::{net::lookup_host, time::timeout};
use url::Host;

pub use url::Url;

const BYTE_LIMIT: usize = 256 * 1024;
const MAX_REDIRECTS: usize = 3;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const TOTAL_TIMEOUT: Duration = Duration::from_secs(8);

pub const FAVICON_CONTENT_TYPES: [&str; 6] = [
    "image/png",
    "image/x-icon",
    "image/vnd.microsoft.icon",
    "image/webp",
    "image/gif",
    "image/jpeg",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FetchKind {
    Html,
    Favicon,
}

#[derive(Debug)]
pub struct EnrichmentResource {
    pub final_url: Url,
    pub content_type: String,
    pub bytes: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Snafu)]
pub enum EnrichmentFetchError {
    #[snafu(display("URL is blocked by the enrichment network policy"))]
    UrlBlocked,
    #[snafu(display("upstream resource could not be fetched"))]
    FetchFailed,
    #[snafu(display("upstream resource has an unsupported content type"))]
    UnsupportedContentType,
    #[snafu(display("upstream resource exceeds the byte limit"))]
    TooLarge,
    #[snafu(display("favicon bytes do not match the raster content type"))]
    InvalidImage,
}

impl EnrichmentFetchError {
    fn code(self) -> &'static str {
        match self {
            Self::UrlBlocked => "url_blocked",
            Self::FetchFailed => "fetch_failed",
            Self::UnsupportedContentType => "unsupported_content_type",
            Self::TooLarge => "too_large",
            Self::InvalidImage => "invalid_image",
        }
    }
}

pub type EnrichmentFetchFuture<'a> =
    Pin<Box<dyn Future<Output = Result<EnrichmentResource, EnrichmentFetchError>> + Send + 'a>>;

pub trait EnrichmentFetcher: std::fmt::Debug + Send + Sync {
    fn fetch<'a>(&'a self, url: Url, kind: FetchKind) -> EnrichmentFetchFuture<'a>;
}

#[derive(Debug, Default)]
pub struct ReqwestEnrichmentFetcher;

struct ValidatingDnsResolver;

impl dns::Resolve for ValidatingDnsResolver {
    fn resolve(&self, name: dns::Name) -> dns::Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let addresses = lookup_host((host.as_str(), 0)).await.map_err(|_| {
                Box::new(EnrichmentFetchError::FetchFailed)
                    as Box<dyn std::error::Error + Send + Sync>
            })?;
            let first = validate_addresses(addresses)
                .map_err(|error| Box::new(error) as Box<dyn std::error::Error + Send + Sync>)?;
            let resolved: dns::Addrs = Box::new(std::iter::once(first));
            Ok(resolved)
        })
    }
}

static SHARED_ENRICHMENT_CLIENT: LazyLock<Result<Client, ()>> = LazyLock::new(|| {
    Client::builder()
        .dns_resolver(Arc::new(ValidatingDnsResolver))
        .redirect(redirect::Policy::none())
        .retry(retry::never())
        .no_proxy()
        .cookie_store(false)
        .no_gzip()
        .no_brotli()
        .no_deflate()
        .no_zstd()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(TOTAL_TIMEOUT)
        .user_agent("AmagiMetadataBot/1.0")
        .build()
        .map_err(|_| ())
});

fn shared_enrichment_client() -> Result<&'static Client, EnrichmentFetchError> {
    SHARED_ENRICHMENT_CLIENT
        .as_ref()
        .map_err(|()| EnrichmentFetchError::FetchFailed)
}

fn map_reqwest_error(error: reqwest::Error) -> EnrichmentFetchError {
    let mut source: Option<&(dyn std::error::Error + 'static)> = Some(&error);
    while let Some(current) = source {
        if let Some(&fetch_error) = current.downcast_ref::<EnrichmentFetchError>() {
            return fetch_error;
        }
        source = current.source();
    }
    EnrichmentFetchError::FetchFailed
}

impl EnrichmentFetcher for ReqwestEnrichmentFetcher {
    fn fetch(&self, url: Url, kind: FetchKind) -> EnrichmentFetchFuture<'_> {
        Box::pin(async move {
            timeout(TOTAL_TIMEOUT, fetch_resource(url, kind))
                .await
                .map_err(|_| EnrichmentFetchError::FetchFailed)?
        })
    }
}

async fn fetch_resource(
    mut url: Url,
    kind: FetchKind,
) -> Result<EnrichmentResource, EnrichmentFetchError> {
    use EnrichmentFetchError as Error;

    let client = shared_enrichment_client()?;
    url.set_fragment(None);
    for redirects in 0..=MAX_REDIRECTS {
        validate_url(&url)?;
        // The shared client resolves DNS once per connection through ValidatingDnsResolver,
        // preventing DNS rebinding while preserving TLS hostname verification.
        let mut response = client
            .get(url.clone())
            .header(header::ACCEPT_ENCODING, "identity")
            .send()
            .await
            .map_err(map_reqwest_error)?;

        if matches!(
            response.status(),
            StatusCode::MOVED_PERMANENTLY
                | StatusCode::FOUND
                | StatusCode::SEE_OTHER
                | StatusCode::TEMPORARY_REDIRECT
                | StatusCode::PERMANENT_REDIRECT
        ) {
            url = redirect_target(&url, response.headers().get(header::LOCATION), redirects)?;
            continue;
        }
        if !response.status().is_success() {
            return Err(Error::FetchFailed);
        }
        if response
            .headers()
            .get_all(header::CONTENT_ENCODING)
            .iter()
            .any(|value| !value.as_bytes().eq_ignore_ascii_case(b"identity"))
        {
            return Err(Error::UnsupportedContentType);
        }
        let content_type = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .map(normalize_mime)
            .filter(|mime| accepts_mime(kind, mime))
            .ok_or(Error::UnsupportedContentType)?;
        if kind == FetchKind::Favicon
            && response
                .content_length()
                .is_some_and(|size| size > BYTE_LIMIT as u64)
        {
            return Err(Error::TooLarge);
        }

        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| Error::FetchFailed)? {
            if append_bounded(&mut bytes, &chunk, kind)? {
                break;
            }
        }
        return Ok(EnrichmentResource {
            final_url: url,
            content_type,
            bytes,
        });
    }
    Err(Error::FetchFailed)
}

fn append_bounded(
    bytes: &mut Vec<u8>,
    chunk: &[u8],
    kind: FetchKind,
) -> Result<bool, EnrichmentFetchError> {
    let remaining = BYTE_LIMIT - bytes.len();
    if kind == FetchKind::Favicon && chunk.len() > remaining {
        return Err(EnrichmentFetchError::TooLarge);
    }
    bytes.extend_from_slice(&chunk[..chunk.len().min(remaining)]);
    Ok(kind == FetchKind::Html && bytes.len() == BYTE_LIMIT)
}

fn redirect_target(
    current: &Url,
    location: Option<&header::HeaderValue>,
    redirects: usize,
) -> Result<Url, EnrichmentFetchError> {
    if redirects >= MAX_REDIRECTS {
        return Err(EnrichmentFetchError::FetchFailed);
    }
    let location = location
        .and_then(|value| value.to_str().ok())
        .filter(|value| !value.trim().is_empty())
        .ok_or(EnrichmentFetchError::FetchFailed)?;
    resolve_reference(current, location)
}

fn validate_url(url: &Url) -> Result<(), EnrichmentFetchError> {
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || !matches!(url.port_or_known_default(), Some(80 | 443))
        || match url.host() {
            Some(Host::Domain(_)) => false,
            Some(Host::Ipv4(address)) => !is_global(IpAddr::V4(address)),
            Some(Host::Ipv6(address)) => !is_global(IpAddr::V6(address)),
            None => true,
        }
    {
        return Err(EnrichmentFetchError::UrlBlocked);
    }
    Ok(())
}

fn validate_reference(reference: &str) -> Result<(), EnrichmentFetchError> {
    if reference.chars().any(char::is_control) {
        return Err(EnrichmentFetchError::UrlBlocked);
    }
    // The URL parser normalizes away empty userinfo. Inspect the authority before parsing.
    let is_slash = |c| matches!(c, '/' | '\\');
    let authority = reference
        .split_once(':')
        .filter(|(scheme, _)| {
            scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https")
        })
        .map(|(_, rest)| rest)
        .or_else(|| {
            let mut chars = reference.chars();
            (chars.next().is_some_and(is_slash) && chars.next().is_some_and(is_slash))
                .then_some(reference)
        });
    if authority.is_some_and(|value| {
        value
            .trim_start_matches(is_slash)
            .split(['/', '\\', '?', '#'])
            .next()
            .is_some_and(|host| host.contains('@'))
    }) {
        return Err(EnrichmentFetchError::UrlBlocked);
    }
    Ok(())
}

fn resolve_reference(base: &Url, reference: &str) -> Result<Url, EnrichmentFetchError> {
    let reference = reference.trim();
    validate_reference(reference)?;
    let mut url = base
        .join(reference)
        .map_err(|_| EnrichmentFetchError::UrlBlocked)?;
    validate_url(&url)?;
    url.set_fragment(None);
    Ok(url)
}

fn validate_addresses(
    mut addresses: impl Iterator<Item = SocketAddr>,
) -> Result<SocketAddr, EnrichmentFetchError> {
    let first = addresses.next().ok_or(EnrichmentFetchError::FetchFailed)?;
    if !is_global(first.ip()) || addresses.any(|address| !is_global(address.ip())) {
        return Err(EnrichmentFetchError::UrlBlocked);
    }
    Ok(first)
}

fn is_global(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(address) => is_global_v4(address),
        IpAddr::V6(address) => {
            if let Some(mapped) = address.to_ipv4_mapped() {
                return is_global_v4(mapped);
            }
            // Only global unicast space, excluding protocol, transition, and documentation blocks.
            let [first, second, ..] = address.segments();
            (0x2000..=0x3fff).contains(&first)
                && !(first == 0x2001 && (second < 0x0200 || second == 0x0db8))
                && first != 0x2002
                && !(first == 0x3fff && second < 0x1000)
        }
    }
}

fn is_global_v4(address: Ipv4Addr) -> bool {
    !matches!(
        address.octets(),
        [0 | 10 | 127 | 224..=255, ..]
            | [100, 64..=127, ..]
            | [169, 254, ..]
            | [172, 16..=31, ..]
            | [192, 0, 0 | 2, _]
            | [192, 88, 99, _]
            | [192, 168, ..]
            | [198, 18 | 19, ..]
            | [198, 51, 100, _]
            | [203, 0, 113, _]
    )
}

fn normalize_mime(value: &str) -> String {
    value
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase()
}

fn accepts_mime(kind: FetchKind, mime: &str) -> bool {
    match kind {
        FetchKind::Html => matches!(mime, "text/html" | "application/xhtml+xml"),
        FetchKind::Favicon => FAVICON_CONTENT_TYPES.contains(&mime),
    }
}

fn image_matches_mime(mime: &str, bytes: &[u8]) -> bool {
    match mime {
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/x-icon" | "image/vnd.microsoft.icon" => {
            matches!(bytes, [0, 0, 1, 0, low, high, ..] if *low != 0 || *high != 0)
        }
        "image/webp" => matches!(
            bytes,
            [
                b'R',
                b'I',
                b'F',
                b'F',
                _,
                _,
                _,
                _,
                b'W',
                b'E',
                b'B',
                b'P',
                ..
            ]
        ),
        "image/gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        "image/jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
        _ => false,
    }
}

#[derive(Debug, Default)]
struct PageHead {
    title: Option<String>,
    description: Option<String>,
    canonical_url: Option<String>,
    icons: Vec<String>,
}

static HEAD: LazyLock<Selector> = LazyLock::new(|| Selector::parse("head").unwrap());
static HEAD_METADATA: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("title, meta, link").unwrap());

fn limited_text(value: &str, max_chars: usize) -> Option<String> {
    let text: String = value
        .trim()
        .chars()
        .filter(|c| *c != '\0')
        .take(max_chars)
        .collect();
    let text = text.trim_end();
    (!text.is_empty()).then(|| text.to_owned())
}

fn page_title(value: &str) -> Option<String> {
    limited_text(&value.split_whitespace().collect::<Vec<_>>().join(" "), 240)
}

fn parse_head(bytes: &[u8], base: &Url, fetch_favicon: bool) -> PageHead {
    let document = Html::parse_document(&String::from_utf8_lossy(bytes));
    let mut page = PageHead::default();
    let mut og_title = None;
    let mut og_description = None;
    let mut icons = Vec::new();
    let mut touch_icons = Vec::new();
    if let Some(head) = document.select(&HEAD).next() {
        for element in head.select(&HEAD_METADATA) {
            let attribute = |name| element.attr(name).unwrap_or_default();
            match element.value().name() {
                "title" if page.title.is_none() => {
                    page.title = page_title(&element.text().collect::<String>());
                }
                "meta" => {
                    let content = attribute("content");
                    if page.description.is_none()
                        && attribute("name").eq_ignore_ascii_case("description")
                    {
                        page.description = limited_text(content, 1000);
                    }
                    if og_title.is_none() && attribute("property").eq_ignore_ascii_case("og:title")
                    {
                        og_title = page_title(content);
                    }
                    if og_description.is_none()
                        && attribute("property").eq_ignore_ascii_case("og:description")
                    {
                        og_description = limited_text(content, 1000);
                    }
                }
                "link" => {
                    let href = attribute("href").trim();
                    if href.is_empty() {
                        continue;
                    }
                    let rel = attribute("rel");
                    if page.canonical_url.is_none()
                        && rel.trim().eq_ignore_ascii_case("canonical")
                        && validate_reference(href).is_ok()
                    {
                        page.canonical_url = base
                            .join(href)
                            .ok()
                            .filter(|url| {
                                matches!(url.scheme(), "http" | "https")
                                    && url.host().is_some()
                                    && url.username().is_empty()
                                    && url.password().is_none()
                                    && url.as_str().len() <= 2048
                            })
                            .map(Into::into);
                    }
                    if !fetch_favicon {
                        continue;
                    }
                    let candidates = if rel
                        .split_ascii_whitespace()
                        .any(|part| part.eq_ignore_ascii_case("icon"))
                    {
                        &mut icons
                    } else if rel.trim().eq_ignore_ascii_case("apple-touch-icon") {
                        &mut touch_icons
                    } else {
                        continue;
                    };
                    if attribute("type")
                        .trim()
                        .eq_ignore_ascii_case("image/svg+xml")
                    {
                        continue;
                    }
                    candidates.push(href.to_owned());
                }
                _ => {}
            }
        }
    }
    page.title = page.title.or(og_title);
    page.description = page.description.or(og_description);
    if fetch_favicon {
        page.icons.extend(icons.into_iter().chain(touch_icons));
        page.icons.push("/favicon.ico".to_owned());
    }
    page
}

pub(crate) struct FetchedPage {
    pub page_title: Option<String>,
    pub description: Option<String>,
    pub canonical_url: Option<String>,
    pub favicon: Option<FetchedFavicon>,
    pub favicon_error: Option<String>,
}

pub(crate) struct FetchedFavicon {
    pub content_type: String,
    pub bytes: Vec<u8>,
}

pub(crate) async fn fetch_page(
    fetcher: &dyn EnrichmentFetcher,
    url: &str,
    fetch_favicon: bool,
) -> Result<FetchedPage, EnrichmentFetchError> {
    let url = url.trim();
    validate_reference(url)?;
    let mut url = Url::parse(url).map_err(|_| EnrichmentFetchError::UrlBlocked)?;
    validate_url(&url)?;
    url.set_fragment(None);
    let resource = fetcher.fetch(url, FetchKind::Html).await?;
    if !accepts_mime(FetchKind::Html, &normalize_mime(&resource.content_type)) {
        return Err(EnrichmentFetchError::UnsupportedContentType);
    }
    let head = parse_head(
        &resource.bytes[..resource.bytes.len().min(BYTE_LIMIT)],
        &resource.final_url,
        fetch_favicon,
    );
    let (favicon, favicon_error) = if fetch_favicon {
        match timeout(
            TOTAL_TIMEOUT,
            fetch_icon(fetcher, &resource.final_url, &head.icons),
        )
        .await
        {
            Ok(Ok(icon)) => (Some(icon), None),
            Ok(Err(error)) => (None, Some(error.code().to_owned())),
            Err(_) => (
                None,
                Some(EnrichmentFetchError::FetchFailed.code().to_owned()),
            ),
        }
    } else {
        (None, None)
    };
    Ok(FetchedPage {
        page_title: head.title,
        description: head.description,
        canonical_url: head.canonical_url,
        favicon,
        favicon_error,
    })
}

async fn fetch_icon(
    fetcher: &dyn EnrichmentFetcher,
    base: &Url,
    icons: &[String],
) -> Result<FetchedFavicon, EnrichmentFetchError> {
    use EnrichmentFetchError as Error;

    let mut first_error = None;
    let mut seen = HashSet::new();
    for reference in icons {
        if !seen.insert(reference.as_str()) {
            continue;
        }
        let url = match resolve_reference(base, reference) {
            Ok(url) if url.path().to_ascii_lowercase().ends_with(".svg") => continue,
            Ok(url) => url,
            Err(error) => {
                first_error.get_or_insert(error);
                continue;
            }
        };
        let error = match fetcher.fetch(url, FetchKind::Favicon).await {
            Ok(resource) => {
                let content_type = normalize_mime(&resource.content_type);
                if !accepts_mime(FetchKind::Favicon, &content_type) {
                    Error::UnsupportedContentType
                } else if resource.bytes.len() > BYTE_LIMIT {
                    Error::TooLarge
                } else if !image_matches_mime(&content_type, &resource.bytes) {
                    Error::InvalidImage
                } else {
                    return Ok(FetchedFavicon {
                        content_type,
                        bytes: resource.bytes,
                    });
                }
            }
            Err(error) => error,
        };
        first_error.get_or_insert(error);
    }
    Err(first_error.unwrap_or(Error::FetchFailed))
}

#[cfg(test)]
mod tests;
