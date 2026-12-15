use axum::{
    extract::{Path, Query, State},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::json;

use crate::{colab, config::Config, exec, grabber, state::AppState};

use super::{bad, cli_json, find, internal, ApiResult, MachineQuery};

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/config", get(get_config).put(put_config))
        .route("/api/accounts/:id/task/start", post(task_start))
        .route("/api/accounts/:id/task/stop", post(task_stop))
        .route("/api/accounts/:id/held/release", post(held_release))
        .route("/api/accounts/:id/held/keepalive", post(held_keepalive))
        .route("/api/accounts/:id/exec", get(exec_get).post(exec_start))
        .route("/api/accounts/:id/exec/cancel", post(exec_cancel))
        .route("/api/accounts/:id/kernel/restart", post(kernel_restart))
}

// ---------- task config (shared by all accounts) ----------

async fn get_config(State(app): State<AppState>) -> ApiResult {
    Ok(Json(json!(app.task())))
}

async fn put_config(State(app): State<AppState>, Json(mut cfg): Json<Config>) -> ApiResult {
    cfg.validate().map_err(bad)?;
    app.update_task(move |c| {
        *c = cfg;
        Ok(())
    })
    .map_err(internal)?;
    app.log("info", "任务配置已保存");
    Ok(Json(json!(app.task())))
}

// ---------- task ----------

#[derive(Deserialize, Default)]
struct StartQuery {
    /// Grab one more machine although the account already holds one.
    #[serde(default)]
    another: bool,
}

async fn task_start(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<StartQuery>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    grabber::start(&acct, q.another).await.map_err(bad)?;
    Ok(Json(json!({ "ok": true })))
}

async fn task_stop(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let stopped = grabber::stop(&acct).await;
    Ok(Json(json!({ "ok": true, "stopped": stopped })))
}

#[derive(Deserialize)]
struct ReleaseReq {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    force: bool,
}

async fn held_release(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<ReleaseReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let msg = grabber::release(&acct, req.name.as_deref(), req.force).await.map_err(bad)?;
    Ok(Json(json!({ "ok": true, "message": msg })))
}

#[derive(Deserialize)]
struct KeepaliveReq {
    #[serde(default)]
    name: Option<String>,
    on: bool,
}

/// Start or stop keeping one machine alive.
async fn held_keepalive(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<KeepaliveReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let name = acct.pick_machine(req.name.as_deref()).map_err(bad)?.name;
    if req.on {
        grabber::keepalive_start(&acct, &name).map_err(bad)?;
    } else {
        grabber::keepalive_stop(&acct, &name).await;
    }
    Ok(Json(json!({ "ok": true })))
}

// ---------- terminal ----------

async fn exec_get(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    Ok(Json(json!({ "execs": exec::snapshots(&acct) })))
}

fn default_exec_timeout() -> u64 {
    300
}

#[derive(Deserialize)]
struct ExecReq {
    code: String,
    #[serde(default)]
    lang: exec::Lang,
    #[serde(default = "default_exec_timeout")]
    timeout_secs: u64,
    /// The machine to run on; may be left out when the account holds one.
    #[serde(default)]
    session: Option<String>,
}

async fn exec_start(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<ExecReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let (run_id, session, _done) =
        exec::start(&acct, req.session.as_deref(), &req.code, req.lang, req.timeout_secs, "web").map_err(bad)?;
    Ok(Json(json!({ "run_id": run_id, "exec": exec::snapshot(&acct, &session) })))
}

async fn exec_cancel(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<MachineQuery>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    Ok(Json(json!({ "cancelled": exec::cancel(&acct, q.session.as_deref()) })))
}

async fn kernel_restart(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<MachineQuery>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let held = acct.pick_machine(q.session.as_deref()).map_err(bad)?;
    let out = colab::simple(&acct, &["restart-kernel", "-s", held.name.as_str()], 120)
        .await
        .map_err(|e| internal(format!("{e:#}")))?;
    if out.ok() {
        acct.log("info", format!("已重启 {} 的内核", held.name));
    }
    Ok(Json(cli_json(&out)))
}
