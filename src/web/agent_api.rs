use axum::{
    body::Bytes,
    extract::{ws::WebSocketUpgrade, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::json;

use crate::{agent, library, state::AppState};

use super::{bad, internal, ApiError};

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/agent/ws", get(agent_ws))
        .route("/api/agent/status", post(agent_status_report))
        .route("/api/agent/package", get(agent_package))
        .route("/api/agent/files", get(agent_files))
        .route("/api/agent/file", get(agent_file_get).put(agent_file_put).delete(agent_file_delete))
        .route(
            "/api/agent/static",
            get(agent_static_get).put(agent_static_put).post(agent_static_activate),
        )
}

fn agent_rejected() -> Response {
    ApiError(StatusCode::UNAUTHORIZED, "令牌无效".into()).into_response()
}

async fn agent_ws(State(app): State<AppState>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let Some((acct, session, hash)) = agent::by_token(&app, &headers) else { return agent_rejected() };
    ws.max_message_size(64 << 20).on_upgrade(move |socket| agent::serve(acct, session, hash, socket))
}

async fn agent_status_report(
    State(app): State<AppState>,
    headers: HeaderMap,
    Json(status): Json<agent::AgentStatus>,
) -> Response {
    let Some((acct, session, _)) = agent::by_token(&app, &headers) else { return agent_rejected() };
    agent::agent_status(&acct, &session, status);
    Json(json!({ "ok": true })).into_response()
}

#[derive(Deserialize)]
struct PluginQuery {
    plugin: String,
}

/// The plugin's current files as a .tgz; `X-Package-Sig` says which.
async fn agent_package(State(app): State<AppState>, headers: HeaderMap, Query(q): Query<PluginQuery>) -> Response {
    let Some((acct, session, _)) = agent::by_token(&app, &headers) else { return agent_rejected() };
    match tokio::task::spawn_blocking(move || agent::package_for(&acct, &session, &q.plugin)).await {
        Ok(Ok((bytes, sig))) => (
            [
                (header::CONTENT_TYPE, "application/gzip".to_string()),
                (header::HeaderName::from_static("x-package-sig"), sig),
            ],
            bytes,
        )
            .into_response(),
        Ok(Err(e)) => bad(e).into_response(),
        Err(e) => internal(e.to_string()).into_response(),
    }
}

#[derive(Deserialize)]
struct AgentFileQuery {
    plugin: String,
    sync: String,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    offset: Option<u64>,
    #[serde(default)]
    total: Option<u64>,
    #[serde(default)]
    mtime: Option<i64>,
}

async fn agent_files(State(app): State<AppState>, headers: HeaderMap, Query(q): Query<AgentFileQuery>) -> Response {
    let Some((acct, session, _)) = agent::by_token(&app, &headers) else { return agent_rejected() };
    let t = match agent::sync_target(&acct, &session, &q.plugin, &q.sync) {
        Ok(t) => t,
        Err(e) => return bad(e).into_response(),
    };
    match tokio::task::spawn_blocking(move || agent::sync_files(&t)).await {
        Ok(Ok(files)) => Json(json!({ "files": files })).into_response(),
        Ok(Err(e)) => bad(e).into_response(),
        Err(e) => internal(e.to_string()).into_response(),
    }
}

async fn agent_file_get(State(app): State<AppState>, headers: HeaderMap, Query(q): Query<AgentFileQuery>) -> Response {
    let Some((acct, session, _)) = agent::by_token(&app, &headers) else { return agent_rejected() };
    let t = match agent::sync_target(&acct, &session, &q.plugin, &q.sync) {
        Ok(t) => t,
        Err(e) => return bad(e).into_response(),
    };
    let Some(path) = q.path else { return bad("缺少 path").into_response() };
    match tokio::task::spawn_blocking(move || agent::sync_read(&t, &path)).await {
        Ok(Ok(Some(bytes))) => ([(header::CONTENT_TYPE, "application/octet-stream")], bytes).into_response(),
        Ok(Ok(None)) => StatusCode::NOT_FOUND.into_response(),
        Ok(Err(e)) => bad(e).into_response(),
        Err(e) => internal(e.to_string()).into_response(),
    }
}

/// One chunk of a file a machine sends from a sync folder (any mode: outputs go to the library).
async fn agent_file_put(
    State(app): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<AgentFileQuery>,
    body: Bytes,
) -> Response {
    let Some((acct, session, _)) = agent::by_token(&app, &headers) else { return agent_rejected() };
    let t = match agent::sync_target(&acct, &session, &q.plugin, &q.sync) {
        Ok(t) => t,
        Err(e) => return bad(e).into_response(),
    };
    let Some(path) = q.path.clone() else { return bad("缺少 path").into_response() };
    let offset = q.offset.unwrap_or(0);
    let total = q.total.unwrap_or(offset + body.len() as u64);
    let mtime = q.mtime.unwrap_or_else(|| chrono::Utc::now().timestamp());
    let mode = t.mode.clone();
    let (plugin, sync) = (q.plugin.clone(), q.sync.clone());
    let done = tokio::task::spawn_blocking(move || {
        let stored = agent::sync_put(&acct, &session, &plugin, &sync, &t, &path, offset, total, mtime, &body)?;
        if let (Some(rel), "outputs") = (&stored, t.mode.as_str()) {
            library::output_arrived(&acct.app, &plugin, rel);
        }
        Ok::<_, String>(stored)
    })
    .await;
    match done {
        Ok(Ok(stored)) => {
            if let Some(rel) = &stored {
                match mode.as_str() {
                    "shared" => {
                        let payload = json!({ "plugin": q.plugin, "sync": q.sync });
                        let _ = app.events.send(("plugin_files".into(), payload.to_string()));
                    }
                    "uploads" => library::push(&app, "uploads", None, Some(&format!("uploads/{rel}"))),
                    _ => library::push(&app, "generated", Some(&q.plugin), Some(&format!("generated/{}/{rel}", q.plugin))),
                }
            }
            Json(json!({ "ok": true, "complete": stored.is_some(), "path": stored })).into_response()
        }
        Ok(Err(e)) => bad(e).into_response(),
        Err(e) => internal(e.to_string()).into_response(),
    }
}

async fn agent_file_delete(
    State(app): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<AgentFileQuery>,
) -> Response {
    let Some((acct, session, _)) = agent::by_token(&app, &headers) else { return agent_rejected() };
    let t = match agent::sync_target(&acct, &session, &q.plugin, &q.sync) {
        Ok(t) => t,
        Err(e) => return bad(e).into_response(),
    };
    let Some(path) = q.path.clone() else { return bad("缺少 path").into_response() };
    let mode = t.mode.clone();
    let a = app.clone();
    match tokio::task::spawn_blocking(move || agent::sync_delete(&a, &t, &path)).await {
        Ok(Ok(())) => {
            match mode.as_str() {
                "shared" => {
                    let payload = json!({ "plugin": q.plugin, "sync": q.sync });
                    let _ = app.events.send(("plugin_files".into(), payload.to_string()));
                }
                "uploads" => library::push(&app, "uploads", None, None),
                _ => {}
            }
            Json(json!({ "ok": true })).into_response()
        }
        Ok(Err(e)) => bad(e).into_response(),
        Err(e) => internal(e.to_string()).into_response(),
    }
}

#[derive(Deserialize)]
struct StaticQuery {
    plugin: String,
    version: String,
    #[serde(default)]
    offset: Option<u64>,
    #[serde(default)]
    total: Option<u64>,
}

async fn agent_static_get(State(app): State<AppState>, headers: HeaderMap, Query(q): Query<StaticQuery>) -> Response {
    let Some((acct, session, _)) = agent::by_token(&app, &headers) else { return agent_rejected() };
    if let Err(e) = agent::mirror_allowed(&acct, &session, &q.plugin) {
        return bad(e).into_response();
    }
    Json(json!({ "have": agent::has_static(&app, &q.plugin, &q.version) })).into_response()
}

async fn agent_static_put(
    State(app): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<StaticQuery>,
    body: Bytes,
) -> Response {
    let Some((acct, session, _)) = agent::by_token(&app, &headers) else { return agent_rejected() };
    if let Err(e) = agent::mirror_allowed(&acct, &session, &q.plugin) {
        return bad(e).into_response();
    }
    let (offset, total) = (q.offset.unwrap_or(0), q.total.unwrap_or(body.len() as u64));
    let a = app.clone();
    match tokio::task::spawn_blocking(move || {
        agent::put_static_chunk(&a, &q.plugin, &session, &q.version, offset, total, &body)
    })
    .await
    {
        Ok(Ok(complete)) => Json(json!({ "ok": true, "complete": complete })).into_response(),
        Ok(Err(e)) => bad(e).into_response(),
        Err(e) => internal(e.to_string()).into_response(),
    }
}

async fn agent_static_activate(
    State(app): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<StaticQuery>,
) -> Response {
    let Some((acct, session, _)) = agent::by_token(&app, &headers) else { return agent_rejected() };
    match agent::activate_static(&acct, &session, &q.plugin, &q.version) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => bad(e).into_response(),
    }
}
