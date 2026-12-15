use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{
    config::ProbeConfig,
    probe::{self, metrics},
    state::AppState,
};

use super::{bad, find, internal, ApiResult, MachineQuery};

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/accounts/:id/probe", get(probe_get))
        .route("/api/accounts/:id/metrics", get(metrics_get).delete(metrics_delete))
        .route("/api/accounts/:id/probe/install", post(probe_install))
        .route("/api/accounts/:id/probe/external", post(probe_external))
        .route("/api/accounts/:id/probe/stop", post(probe_stop))
        .route("/api/probe/settings", get(probe_settings_get).put(probe_settings_put))
}

/// Probe reports use the machine token, not the panel cookie.
pub(super) fn report_routes() -> Router<AppState> {
    Router::new().route("/api/probe", post(probe_report))
}

// ---------- monitoring probe ----------

async fn probe_report(State(app): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .map(str::trim)
        .unwrap_or("");
    if token.is_empty() {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "stop": true }))).into_response();
    }
    let (status, reply) = probe::report(&app, token, &body);
    (status, Json(reply)).into_response()
}

async fn probe_get(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    Ok(Json(json!(probe::view(&acct, true))))
}

async fn probe_install(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<MachineQuery>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let msg = probe::install(&acct, q.session.as_deref()).await.map_err(bad)?;
    Ok(Json(json!({ "ok": true, "message": msg })))
}

async fn probe_settings_get(State(app): State<AppState>) -> Json<Value> {
    Json(json!(app.probe_config()))
}

async fn probe_settings_put(State(app): State<AppState>, Json(mut cfg): Json<ProbeConfig>) -> ApiResult {
    cfg.validate().map_err(bad)?;
    let saved = cfg.clone();
    app.update_config(move |c| {
        c.probe = cfg;
        Ok(())
    })
    .map_err(internal)?;
    Ok(Json(json!(saved)))
}

#[derive(Deserialize)]
struct ExternalProbeReq {
    name: String,
}

async fn probe_external(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<ExternalProbeReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let code = probe::register_external(&acct, &req.name).map_err(bad)?;
    Ok(Json(json!({ "code": code })))
}

#[derive(Deserialize)]
struct ProbeStopReq {
    session: String,
}

async fn probe_stop(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<ProbeStopReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    Ok(Json(json!({ "stopped": probe::stop(&acct, &req.session) })))
}

// ---------- monitoring history ----------

#[derive(Deserialize)]
struct MetricsQuery {
    #[serde(default = "default_metrics_range")]
    range: String,
    session: Option<String>,
}

#[derive(Deserialize)]
struct MetricsDeleteQuery {
    session: Option<String>,
}

fn default_metrics_range() -> String {
    "1h".into()
}

async fn metrics_get(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<MetricsQuery>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let data_dir = app.data_dir.clone();
    let account = acct.id().to_string();
    let (range, session) = (q.range.clone(), q.session.clone().filter(|s| !s.is_empty()));
    // reading up to 30 days of files: keep it off the async workers
    let (series, (bytes, oldest)) = tokio::task::spawn_blocking(move || {
        (
            metrics::series(&data_dir, &account, &range, session.as_deref()),
            metrics::usage(&data_dir, &account),
        )
    })
    .await
    .map_err(|e| internal(e.to_string()))?;
    let series = series.ok_or_else(|| bad("不支持的时间范围"))?;
    Ok(Json(json!({ "series": series, "storage": { "bytes": bytes, "oldest_day": oldest } })))
}

async fn metrics_delete(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<MetricsDeleteQuery>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    probe::delete_history(&acct, q.session.as_deref().filter(|s| !s.is_empty())).map_err(internal)?;
    Ok(Json(json!({ "ok": true })))
}
