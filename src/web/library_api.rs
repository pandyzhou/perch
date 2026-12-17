use std::collections::HashSet;

use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Query, State},
    http::HeaderMap,
    response::Response,
    routing::{get, post, put},
    Json, Router,
};
use serde::Deserialize;
use serde_json::json;

use crate::{library, state::AppState};

use super::{bad, internal, ApiResult};

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/library", get(library_list))
        .route("/api/library/file", get(library_file))
        .route("/api/library/thumb", get(library_thumb))
        .route("/api/library/delete", post(library_delete))
        .route("/api/library/meta", put(library_meta))
        .route("/api/library/upload", post(library_upload).layer(DefaultBodyLimit::max(201 << 20)))
        .route("/api/library/pending", get(library_pending).post(library_decide))
}

#[derive(Deserialize)]
struct LibraryQuery {
    refresh: Option<String>,
    #[serde(default)]
    section: Option<String>,
    #[serde(default)]
    plugin: Option<String>,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    mine: Option<String>,
    #[serde(default)]
    offset: usize,
    #[serde(default)]
    limit: Option<usize>,
}

async fn library_list(State(app): State<AppState>, Query(q): Query<LibraryQuery>) -> ApiResult {
    let query = library::Query {
        refresh: matches!(q.refresh.as_deref(), Some("1" | "true")),
        section: q.section,
        plugin: q.plugin,
        kind: q.kind,
        mine: matches!(q.mine.as_deref(), Some("1" | "true")),
        offset: q.offset,
        limit: q.limit.unwrap_or(60).clamp(1, 200),
    };
    let listing = tokio::task::spawn_blocking(move || library::list(&app, &query))
        .await
        .map_err(|e| internal(e.to_string()))?
        .map_err(bad)?;
    Ok(Json(json!(listing)))
}

#[derive(Deserialize)]
struct LibraryPathQuery {
    path: String,
    /// The mtime the page knows the file by: a match makes the answer cacheable for good.
    v: Option<String>,
}

async fn library_file(State(app): State<AppState>, Query(q): Query<LibraryPathQuery>, headers: HeaderMap) -> Response {
    let v = q.v.as_deref().and_then(|v| v.parse::<i64>().ok());
    library::serve_file(&app, &q.path, &headers, v).await
}

#[derive(Deserialize)]
struct LibraryThumbQuery {
    path: String,
    size: Option<String>,
    v: Option<String>,
}

async fn library_thumb(State(app): State<AppState>, Query(q): Query<LibraryThumbQuery>, headers: HeaderMap) -> Response {
    let view = q.size.as_deref() == Some("view");
    let v = q.v.as_deref().and_then(|v| v.parse::<i64>().ok());
    library::thumb_response(&app, &q.path, view, v, &headers).await
}

#[derive(Deserialize)]
struct PathsReq {
    paths: Vec<String>,
}

/// Delete library items; the machines are not touched.
async fn library_delete(State(app): State<AppState>, Json(req): Json<PathsReq>) -> ApiResult {
    if req.paths.is_empty() || req.paths.len() > 500 {
        return Err(bad("没有选文件"));
    }
    let a = app.clone();
    let done = tokio::task::spawn_blocking(move || library::delete(&a, &req.paths))
        .await
        .map_err(|e| internal(e.to_string()))?
        .inspect_err(|_| {
            // A later file can fail after earlier deletions have already succeeded.
            library::push(&app, "", None, None);
        })
        .map_err(bad)?;
    let mut seen = HashSet::new();
    for (section, plugin) in done {
        if seen.insert((section, plugin.clone())) {
            library::push(&app, section, plugin.as_deref(), None);
        }
    }
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct MetaReq {
    path: String,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    text: Option<String>,
}

/// Set an item's title and/or text (its sidecar); an empty string clears, a key not sent stays.
async fn library_meta(State(app): State<AppState>, Json(req): Json<MetaReq>) -> ApiResult {
    let a = app.clone();
    let item = tokio::task::spawn_blocking(move || library::set_meta(&a, &req.path, req.title, req.text))
        .await
        .map_err(|e| internal(e.to_string()))?
        .map_err(bad)?;
    library::push(&app, item.section, item.plugin.as_deref(), Some(&item.path));
    Ok(Json(json!(item)))
}

#[derive(Deserialize)]
struct UploadQuery {
    name: String,
}

/// An upload into the library's uploads (the bytes are the body).
async fn library_upload(State(app): State<AppState>, Query(q): Query<UploadQuery>, body: Body) -> ApiResult {
    let item = library::upload(&app, &q.name, body).await.map_err(bad)?;
    library::push(&app, "uploads", None, Some(&item.path));
    app.log("info", format!("素材库收到上传：{}", item.name));
    Ok(Json(json!(item)))
}

#[derive(Deserialize)]
struct PendingQuery {
    plugin: String,
}

/// A plugin's new files that wait for the user's verdict.
async fn library_pending(State(app): State<AppState>, Query(q): Query<PendingQuery>) -> ApiResult {
    let p = tokio::task::spawn_blocking(move || library::pending(&app, &q.plugin))
        .await
        .map_err(|e| internal(e.to_string()))?
        .map_err(bad)?;
    Ok(Json(json!(p)))
}

#[derive(Deserialize)]
struct VerdictReq {
    plugin: String,
    /// File names of waiting files.
    names: Vec<String>,
    /// true: kept (moved up to gen/); false: deleted.
    keep: bool,
}

async fn library_decide(State(app): State<AppState>, Json(req): Json<VerdictReq>) -> ApiResult {
    if req.names.is_empty() || req.names.len() > 200 {
        return Err(bad("没有选文件"));
    }
    let a = app.clone();
    let plugin = req.plugin.clone();
    let done = tokio::task::spawn_blocking(move || library::decide(&a, &req.plugin, &req.names, req.keep))
        .await
        .map_err(|e| internal(e.to_string()))?
        .map_err(bad);
    // Even a failed batch can have moved some files into the library.
    library::push(&app, "generated", Some(&plugin), None);
    Ok(Json(json!(done?)))
}
