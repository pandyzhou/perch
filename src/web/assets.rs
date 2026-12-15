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
        .route("/", get(|| async { ([NO_CACHE], Html(INDEX_RENDERED.as_str())) }))
        .route("/app.js", get(|uri: Uri| async move { asset(&uri, JS, APP_JS) }))
        .route("/library.js", get(|uri: Uri| async move { asset(&uri, JS, LIBRARY_JS) }))
        .route("/plugins.js", get(|uri: Uri| async move { asset(&uri, JS, PLUGINS_JS) }))
        .route("/pagegen.js", get(|uri: Uri| async move { asset(&uri, JS, PAGEGEN_JS) }))
        .route("/components.js", get(|uri: Uri| async move { asset(&uri, JS, COMPONENTS_JS) }))
        .route("/runners.js", get(|uri: Uri| async move { asset(&uri, JS, RUNNERS_JS) }))
        .route("/chat.js", get(|uri: Uri| async move { asset(&uri, JS, CHAT_JS) }))
        .route("/markdown.js", get(|uri: Uri| async move { asset(&uri, JS, MARKDOWN_JS) }))
        .route("/buildbox-prelude.js", get(|uri: Uri| async move { asset(&uri, JS, BUILDBOX_PRELUDE_JS) }))
        .route("/buildbox.html", get(|uri: Uri| async move { buildbox_page(&uri) }))
        // the guide changes with the docs, not with the page code: always asked for again
        .route("/guide.html", get(|| async { ([NO_CACHE], Html(GUIDE_HTML)) }))
        .route("/style.css", get(|uri: Uri| async move { asset(&uri, "text/css; charset=utf-8", STYLE_CSS) }))
        .route("/vendor/photoswipe.umd.min.js", get(|uri: Uri| async move { asset(&uri, JS, PHOTOSWIPE_JS) }))
        .route(
            "/vendor/photoswipe.LICENSE.txt",
            get(|| async { ([(header::CONTENT_TYPE, "text/plain; charset=utf-8"), NO_CACHE], PHOTOSWIPE_LICENSE) }),
        )
        .route("/fonts/:name", get(font_file))
}

const INDEX_HTML: &str = include_str!("../../static/index.html");
const APP_JS: &str = include_str!("../../static/app.js");
const LIBRARY_JS: &str = include_str!("../../static/library.js");
const PLUGINS_JS: &str = include_str!("../../static/plugins.js");
const STYLE_CSS: &str = include_str!("../../static/style.css");
// the generated plugin pages (docs/architecture.md)
const PAGEGEN_JS: &str = include_str!("../../static/pagegen.js");
const COMPONENTS_JS: &str = include_str!("../../static/components.js");
/// Also holds the build box's parent side (BuildBox).
const RUNNERS_JS: &str = include_str!("../../static/runners.js");
// the chat page (docs/architecture.md); the API tab is in app.js, its styles in style.css
const CHAT_JS: &str = include_str!("../../static/chat.js");
const MARKDOWN_JS: &str = include_str!("../../static/markdown.js");
/// Fetched as text by BuildBox (runners.js) and run in front of build.js inside the build box's Worker.
const BUILDBOX_PRELUDE_JS: &str = include_str!("../../static/buildbox-prelude.js");
/// The build box's frame document.
const BUILDBOX_HTML: &str = include_str!("../../static/buildbox.html");
/// The plugin authoring guide, a page of its own.
const GUIDE_HTML: &str = include_str!("../../static/guide.html");
/// PhotoSwipe's core build as its npm package ships it (the version is in its first lines):
/// the image page's enlarged view zooms, pans and swipes the picture with it.
const PHOTOSWIPE_JS: &str = include_str!("../../static/vendor/photoswipe.umd.min.js");
const PHOTOSWIPE_LICENSE: &str = include_str!("../../static/vendor/photoswipe.LICENSE.txt");

/// Fingerprint of the page code. Open tabs compare it with their own copy and
/// reload when the container has been updated.
pub(super) static ASSET_VERSION: LazyLock<String> = LazyLock::new(|| {
    let mut h = Sha256::new();
    h.update(env!("CARGO_PKG_VERSION"));
    h.update(INDEX_HTML);
    h.update(APP_JS);
    h.update(LIBRARY_JS);
    h.update(PLUGINS_JS);
    h.update(STYLE_CSS);
    h.update(PHOTOSWIPE_JS);
    h.update(PAGEGEN_JS);
    h.update(COMPONENTS_JS);
    h.update(RUNNERS_JS);
    h.update(CHAT_JS);
    h.update(MARKDOWN_JS);
    h.update(BUILDBOX_PRELUDE_JS);
    // the frame is asked for with ?v= too, and kept for good under that address
    h.update(BUILDBOX_HTML);
    h.finalize().iter().take(6).map(|b| format!("{b:02x}")).collect()
});
static INDEX_RENDERED: LazyLock<String> =
    LazyLock::new(|| INDEX_HTML.replace("__ASSET_VERSION__", &ASSET_VERSION));

pub(super) const NO_CACHE: (header::HeaderName, &str) = (header::CACHE_CONTROL, "no-cache");
/// For a file asked for with `?v=<ASSET_VERSION>`: a new version has a new address, so this one can be kept.
const VERSIONED: (header::HeaderName, &str) = (header::CACHE_CONTROL, "public, max-age=31536000, immutable");

const JS: &str = "application/javascript; charset=utf-8";

/// One of the page's files (its scripts, its style sheet, PhotoSwipe). Only the address the current
/// page asks for may be kept for good; any other (an older page's version, no version at all) is asked
/// for again each time.
fn asset(uri: &Uri, content_type: &'static str, body: &'static str) -> Response {
    ([(header::CONTENT_TYPE, content_type), page_cache(uri)], body).into_response()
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
}
