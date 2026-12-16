use std::sync::LazyLock;

use axum::{
    extract::Path,
    http::{header, StatusCode, Uri},
    response::{Html, IntoResponse, Response},
    routing::get,
    Router,
};
use sha2::{Digest, Sha256};

use crate::state::AppState;

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(|| async { index_page() }))
        // the React build's hashed files (JS, CSS, ...)
        .route("/ui/*path", get(|Path(path): Path<String>| async move { ui_file(&path) }))
        .route("/buildbox-prelude.js", get(|uri: Uri| async move { asset(&uri, JS, BUILDBOX_PRELUDE_JS) }))
        .route("/buildbox.html", get(|uri: Uri| async move { buildbox_page(&uri) }))
        // the guide changes with the docs, not with the page code: always asked for again
        .route("/guide.html", get(|| async { ([NO_CACHE], Html(GUIDE_HTML)) }))
        // the guide's style sheet only (the React page has its own, in /ui/): linked by the guide without a
        // version, so always asked for again, and not part of ASSET_VERSION, like the guide itself
        .route("/style.css", get(|| async { ([(header::CONTENT_TYPE, "text/css; charset=utf-8"), NO_CACHE], STYLE_CSS) }))
        .route("/vendor/photoswipe.umd.min.js", get(|uri: Uri| async move { asset(&uri, JS, PHOTOSWIPE_JS) }))
        .route(
            "/vendor/photoswipe.LICENSE.txt",
            get(|| async { ([(header::CONTENT_TYPE, "text/plain; charset=utf-8"), NO_CACHE], PHOTOSWIPE_LICENSE) }),
        )
        .route("/fonts/:name", get(font_file))
}

// The React front end as Vite built it (web/dist): `static WEB_DIST`, a table of (relative path, bytes)
// that build.rs writes; empty when the binary was compiled without the front end (check builds only).
include!(concat!(env!("OUT_DIR"), "/web_dist.rs"));

/// The guide's style sheet (static/guide.html links it); the React page does not use it.
const STYLE_CSS: &str = include_str!("../../static/style.css");
/// Fetched as text by the page's build box code and run in front of build.js inside the build box's Worker.
const BUILDBOX_PRELUDE_JS: &str = include_str!("../../static/buildbox-prelude.js");
/// The build box's frame document.
const BUILDBOX_HTML: &str = include_str!("../../static/buildbox.html");
/// The plugin authoring guide, a page of its own.
const GUIDE_HTML: &str = include_str!("../../static/guide.html");
/// PhotoSwipe's core build as its npm package ships it (the version is in its first lines):
/// the image page's enlarged view zooms, pans and swipes the picture with it.
const PHOTOSWIPE_JS: &str = include_str!("../../static/vendor/photoswipe.umd.min.js");
const PHOTOSWIPE_LICENSE: &str = include_str!("../../static/vendor/photoswipe.LICENSE.txt");

/// Fingerprint of the page code: the version of the program, every file of the React build, and the files
/// the page asks for with `?v=` (PhotoSwipe, the build box). The guide and its style sheet are left out on
/// purpose: an edit of the docs must not make every open tab reload. Open tabs compare it with their own
/// copy and reload when the container has been updated.
pub(super) static ASSET_VERSION: LazyLock<String> = LazyLock::new(|| {
    let mut h = Sha256::new();
    h.update(env!("CARGO_PKG_VERSION"));
    for (path, bytes) in WEB_DIST {
        h.update(path);
        h.update(bytes);
    }
    h.update(PHOTOSWIPE_JS);
    h.update(BUILDBOX_PRELUDE_JS);
    // the frame is asked for with ?v= too, and kept for good under that address
    h.update(BUILDBOX_HTML);
    h.finalize().iter().take(6).map(|b| format!("{b:02x}")).collect()
});
/// The React page with the version filled in; None when the binary holds no front end.
static INDEX_RENDERED: LazyLock<Option<String>> = LazyLock::new(|| {
    WEB_DIST
        .iter()
        .find(|(path, _)| *path == "index.html")
        .map(|(_, bytes)| String::from_utf8_lossy(bytes).replace("__ASSET_VERSION__", &ASSET_VERSION))
});

pub(super) const NO_CACHE: (header::HeaderName, &str) = (header::CACHE_CONTROL, "no-cache");
/// For a file asked for with `?v=<ASSET_VERSION>`: a new version has a new address, so this one can be kept.
const VERSIONED: (header::HeaderName, &str) = (header::CACHE_CONTROL, "public, max-age=31536000, immutable");

const JS: &str = "application/javascript; charset=utf-8";

/// One of the files the page asks for with `?v=` (PhotoSwipe, the build box's prelude). Only the address
/// the current page asks for may be kept for good; any other (an older page's version, no version at all)
/// is asked for again each time.
fn asset(uri: &Uri, content_type: &'static str, body: &'static str) -> Response {
    ([(header::CONTENT_TYPE, content_type), page_cache(uri)], body).into_response()
}

/// The page: `index.html` of the React build, asked for again each time (it carries the version the
/// open tab compares). A binary compiled without the front end (a check build) says so.
fn index_page() -> Response {
    match INDEX_RENDERED.as_deref() {
        Some(html) => ([NO_CACHE], Html(html)).into_response(),
        None => (StatusCode::SERVICE_UNAVAILABLE, Html("这个程序编译时没有带上前端页面（web/dist）。")).into_response(),
    }
}

/// A file of the React build under `ui/`. Vite names these by the hash of their content, so an address
/// never changes what it holds and the file can be kept for good. The lookup is an exact match in the
/// static table: no file system path is built from the request.
fn ui_file(path: &str) -> Response {
    let wanted = format!("ui/{path}");
    match WEB_DIST.iter().find(|(name, _)| *name == wanted) {
        Some((name, bytes)) => ([(header::CONTENT_TYPE, content_type(name)), VERSIONED], *bytes).into_response(),
        None => (StatusCode::NOT_FOUND, [NO_CACHE], "not found").into_response(),
    }
}

/// Content-Type of a file of the build by its extension.
fn content_type(name: &str) -> &'static str {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "js" | "mjs" => JS,
        "css" => "text/css; charset=utf-8",
        "html" => "text/html; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Cache-Control of a page file: kept for good when asked for with the current version.
fn page_cache(uri: &Uri) -> (header::HeaderName, &'static str) {
    let current = uri.query().and_then(|q| q.strip_prefix("v=")) == Some(ASSET_VERSION.as_str());
    if current {
        VERSIONED
    } else {
        NO_CACHE
    }
}

/// The build box's policy (docs/architecture.md, confirmed by the spike in headless
/// Edge): its own sandbox and opaque origin, scripts only inline or from blob: Workers, no
/// network of any kind. It is the only thing that stops a dynamic import() in plugin code, so
/// it is always sent and never loosened: no 'unsafe-eval', no allow-same-origin, no sources.
/// The unit test below holds it to this text; the mock's copy must be the same string.
const BUILDBOX_CSP: &str = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; child-src blob:; connect-src 'none'; img-src 'none'; style-src 'none'; font-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

/// The frame document of the build box, where plugin scripts run (in a Worker it starts). No
/// login (it holds no data); its own headers, so it never inherits the panel's policy.
fn buildbox_page(uri: &Uri) -> Response {
    (
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CONTENT_SECURITY_POLICY, BUILDBOX_CSP),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            page_cache(uri),
        ],
        BUILDBOX_HTML,
    )
        .into_response()
}

/// Self-hosted font files (MiSans chunks, u_DIN 1451 Mittelschrift) and their licenses.
async fn font_file(Path(name): Path<String>) -> Response {
    let safe = !name.is_empty()
        && !name.contains("..")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    let (content_type, cache) = if name.ends_with(".woff2") {
        ("font/woff2", "public, max-age=31536000, immutable")
    } else if name.ends_with(".ttf") {
        ("font/ttf", "public, max-age=31536000, immutable")
    } else if name.ends_with(".css") {
        ("text/css; charset=utf-8", "public, max-age=86400")
    } else if name.ends_with(".txt") {
        ("text/plain; charset=utf-8", "public, max-age=86400")
    } else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !safe {
        return StatusCode::NOT_FOUND.into_response();
    }
    let dir = std::env::var("FONTS_DIR").unwrap_or_else(|_| "fonts".into());
    match tokio::fs::read(std::path::Path::new(&dir).join(&name)).await {
        Ok(bytes) => (
            [(header::CONTENT_TYPE, content_type), (header::CACHE_CONTROL, cache)],
            bytes,
        )
            .into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header_of(resp: &Response, name: header::HeaderName) -> String {
        resp.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string()
    }

    /// Loosening the build box's policy needs a change here too, on purpose.
    #[test]
    fn the_buildbox_policy_is_not_loosened() {
        assert_eq!(
            BUILDBOX_CSP,
            "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; \
             child-src blob:; connect-src 'none'; img-src 'none'; style-src 'none'; font-src 'none'; \
             media-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; \
             frame-ancestors 'self'"
        );
        for never in ["unsafe-eval", "allow-same-origin", "allow-top-navigation", "allow-popups", "allow-forms", "http", "*"] {
            assert!(!BUILDBOX_CSP.contains(never), "{never}");
        }
    }

    #[test]
    fn the_buildbox_frame_is_sent_with_its_policy() {
        let current = format!("/buildbox.html?v={}", ASSET_VERSION.as_str());
        for (uri, cache) in [("/buildbox.html", NO_CACHE.1), ("/buildbox.html?v=old", NO_CACHE.1), (current.as_str(), VERSIONED.1)] {
            let resp = buildbox_page(&uri.parse::<Uri>().unwrap());
            assert_eq!(header_of(&resp, header::CONTENT_SECURITY_POLICY), BUILDBOX_CSP);
            assert_eq!(header_of(&resp, header::REFERRER_POLICY), "no-referrer");
            assert_eq!(header_of(&resp, header::X_CONTENT_TYPE_OPTIONS), "nosniff");
            assert_eq!(header_of(&resp, header::CONTENT_TYPE), "text/html; charset=utf-8");
            assert_eq!(header_of(&resp, header::CACHE_CONTROL), cache, "{uri}");
        }
    }

    #[test]
    fn page_scripts_are_kept_only_for_the_current_version() {
        let current = format!("/buildbox-prelude.js?v={}", ASSET_VERSION.as_str());
        let resp = asset(&current.parse::<Uri>().unwrap(), JS, BUILDBOX_PRELUDE_JS);
        assert_eq!(header_of(&resp, header::CACHE_CONTROL), VERSIONED.1);
        let resp = asset(&"/buildbox-prelude.js".parse::<Uri>().unwrap(), JS, BUILDBOX_PRELUDE_JS);
        assert_eq!(header_of(&resp, header::CACHE_CONTROL), NO_CACHE.1);
    }

    #[test]
    fn content_types_follow_the_extension() {
        assert_eq!(content_type("ui/index-abc.js"), JS);
        assert_eq!(content_type("ui/index-abc.css"), "text/css; charset=utf-8");
        assert_eq!(content_type("ui/logo.svg"), "image/svg+xml");
        assert_eq!(content_type("ui/font.woff2"), "font/woff2");
        assert_eq!(content_type("ui/file.unknown"), "application/octet-stream");
        assert_eq!(content_type("noextension"), "application/octet-stream");
    }

    #[test]
    fn an_unknown_address_under_ui_is_not_found() {
        for path in ["no-such-file.js", "../index.html", "", "a/b/c.css"] {
            let resp = ui_file(path);
            assert_eq!(resp.status(), StatusCode::NOT_FOUND, "{path}");
            assert_eq!(header_of(&resp, header::CACHE_CONTROL), NO_CACHE.1, "{path}");
        }
    }

    #[test]
    fn the_page_is_the_react_build_or_says_it_is_missing() {
        let resp = index_page();
        if WEB_DIST.iter().any(|(path, _)| *path == "index.html") {
            assert_eq!(resp.status(), StatusCode::OK);
            assert_eq!(header_of(&resp, header::CACHE_CONTROL), NO_CACHE.1);
            let html = INDEX_RENDERED.as_deref().unwrap_or("");
            assert!(!html.is_empty());
            assert!(!html.contains("__ASSET_VERSION__"));
        } else {
            assert_eq!(resp.status(), StatusCode::SERVICE_UNAVAILABLE);
            assert!(INDEX_RENDERED.is_none());
        }
    }

    #[test]
    fn the_paths_of_the_build_are_relative_with_forward_slashes() {
        for (path, _) in WEB_DIST {
            assert!(!path.is_empty());
            assert!(!path.starts_with('/'), "{path}");
            assert!(!path.contains('\\'), "{path}");
            assert!(!path.split('/').any(|part| part.is_empty() || part == ".."), "{path}");
        }
    }
}
