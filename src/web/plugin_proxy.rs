use axum::{
    body::Bytes,
    extract::{ws::WebSocketUpgrade, State},
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Redirect, Response},
    routing::{any, get},
    Router,
};

use crate::{agent, auth, colab, plugins, state::AppState};

use super::ApiError;

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/p/*rest", any(plugin_page))
        // files a page asks for by absolute path (tab-icon frames, icons)
        .route("/assets/*rest", get(plugin_root_asset))
        .route("/favicon.ico", get(plugin_root_asset))
}

/// Panel login, plus same-origin for anything that can change state. Some(response) = refused.
fn page_reject(app: &AppState, headers: &HeaderMap, method: &Method, websocket: bool) -> Option<Response> {
    if !auth::is_logged_in(app, headers) {
        return Some(if *method == Method::GET && !websocket {
            Redirect::to("/").into_response()
        } else {
            ApiError(StatusCode::UNAUTHORIZED, "未登录".into()).into_response()
        });
    }
    let header_str = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or("");
    if header_str("sec-fetch-site") == "cross-site" && header_str("sec-fetch-mode") != "navigate" {
        return Some(StatusCode::FORBIDDEN.into_response());
    }
    if websocket || !matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) {
        let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok());
        let host = headers.get(header::HOST).and_then(|v| v.to_str().ok());
        if let (Some(origin), Some(host)) = (origin, host) {
            if origin.split("://").nth(1).unwrap_or(origin) != host {
                return Some(ApiError(StatusCode::FORBIDDEN, "不允许的 Origin".into()).into_response());
            }
        }
    }
    None
}

/// Everything under /p/<account>/<session>/<plugin>/: that plugin's service on that machine,
/// its pages, API and WebSockets.
async fn plugin_page(
    State(app): State<AppState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    ws: Option<WebSocketUpgrade>,
    body: Bytes,
) -> Response {
    // the raw path: a service may encode "/" inside names as %2F, which must survive
    let Some(rest) = uri.path().strip_prefix("/p/") else { return StatusCode::NOT_FOUND.into_response() };
    let mut parts = rest.splitn(4, '/');
    let (id, session, plugin) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    if !colab::valid_session_name(session) || !plugins::valid_id(plugin) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(tail) = parts.next() else {
        // /p/<account>/<session>/<plugin> -> .../ so the page's relative URLs resolve under it
        if app.acct(id).is_none() {
            return StatusCode::NOT_FOUND.into_response();
        }
        return Redirect::to(&format!("/p/{id}/{session}/{plugin}/")).into_response();
    };
    if let Some(r) = page_reject(&app, &headers, &method, ws.is_some()) {
        return r;
    }
    let Some(acct) = app.acct(id) else { return StatusCode::NOT_FOUND.into_response() };
    let (session, plugin) = (session.to_string(), plugin.to_string());
    let path = match uri.query() {
        Some(q) => format!("/{tail}?{q}"),
        None => format!("/{tail}"),
    };
    if let Some(ws) = ws {
        return ws
            .max_message_size(64 << 20)
            .on_upgrade(move |socket| agent::proxy_ws(acct, session, plugin, path, socket));
    }
    agent::proxy_http(&acct, &session, &plugin, method, &path, &headers, body).await
}

/// A page asks for a few files by absolute path instead of under /p/<account>/<session>/<plugin>/:
/// they come from the plugin of the page that asked (its Referer).
async fn plugin_root_asset(State(app): State<AppState>, uri: Uri, headers: HeaderMap) -> Response {
    let from = headers
        .get(header::REFERER)
        .and_then(|v| v.to_str().ok())
        .and_then(|r| r.split("/p/").nth(1))
        .and_then(|rest| {
            let mut p = rest.split('/');
            Some((p.next()?.to_string(), p.next()?.to_string(), p.next()?.to_string()))
        });
    let Some((id, session, plugin)) = from else { return StatusCode::NOT_FOUND.into_response() };
    if !colab::valid_session_name(&session) || !plugins::valid_id(&plugin) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(acct) = app.acct(&id) else { return StatusCode::NOT_FOUND.into_response() };
    if let Some(r) = page_reject(&app, &headers, &Method::GET, false) {
        return r;
    }
    let path = match uri.query() {
        Some(q) => format!("{}?{q}", uri.path()),
        None => uri.path().to_string(),
    };
    agent::proxy_http(&acct, &session, &plugin, Method::GET, &path, &headers, Bytes::new()).await
}
