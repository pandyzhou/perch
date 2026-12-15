use std::{convert::Infallible, sync::LazyLock};

use axum::{
    extract::State,
    http::header,
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse,
    },
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use tokio_stream::{wrappers::BroadcastStream, StreamExt};

use crate::{
    auth, colab,
    config::{GPU_MODELS, TPU_MODELS},
    expand,
    state::AppState,
};

use super::assets::ASSET_VERSION;

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/status", get(get_status))
        .route("/api/logs", get(get_logs))
        .route("/api/events", get(events))
        .route("/api/meta", get(get_meta))
}

/// Changes on every process start, so tabs know the log ids started over.
static BOOT_ID: LazyLock<String> = LazyLock::new(|| auth::random_token(12));

async fn get_status(State(app): State<AppState>) -> Json<Value> {
    let mut list = Vec::new();
    for acct in app.all_accts() {
        list.push(json!({ "account": acct.id(), "status": acct.status() }));
    }
    Json(json!({ "accounts": list, "version": ASSET_VERSION.as_str() }))
}

async fn get_logs(State(app): State<AppState>) -> Json<Value> {
    Json(json!({ "logs": app.logs() }))
}

async fn events(State(app): State<AppState>) -> impl IntoResponse {
    let hello = Event::default()
        .event("hello")
        .data(json!({ "version": ASSET_VERSION.as_str(), "boot": BOOT_ID.as_str(), "settings": expand::settings_view(&app.settings()) }).to_string());
    let updates = BroadcastStream::new(app.events.subscribe()).filter_map(|msg| match msg {
        Ok((event, data)) => Some(Ok::<Event, Infallible>(Event::default().event(event).data(data))),
        Err(_) => None,
    });
    let stream = tokio_stream::once(Ok::<Event, Infallible>(hello)).chain(updates);
    // Tell nginx/OpenResty reverse proxies not to buffer the event stream.
    (
        [(header::HeaderName::from_static("x-accel-buffering"), "no")],
        Sse::new(stream).keep_alive(KeepAlive::default()),
    )
}

async fn get_meta(State(app): State<AppState>) -> Json<Value> {
    let version = match colab::simple(&app.default_acct(), &["version"], 30).await {
        Ok(out) if out.ok() => out.stdout.trim().to_string(),
        Ok(out) => format!("获取失败：{}", out.summary()),
        Err(e) => format!("{e:#}"),
    };
    Json(json!({ "gpu_models": GPU_MODELS, "tpu_models": TPU_MODELS, "cli_version": version }))
}
