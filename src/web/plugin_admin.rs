use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post, put},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Map, Value};

use crate::{agent, plugins, state::AppState};

use super::{assets::NO_CACHE, bad, find, internal, ApiError, ApiResult};

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/plugins", get(plugins_get))
        .route("/api/plugins/install", post(plugins_install).layer(DefaultBodyLimit::max(51 << 20)))
        .route("/api/plugins/machines", get(plugins_machines))
        .route("/api/plugins/deploy", post(plugins_deploy))
        .route("/api/plugins/stop", post(plugins_stop))
        .route("/api/plugins/agent/restart", post(plugins_agent_restart))
        .route("/api/plugins/log", get(plugins_log))
        .route("/api/plugins/builtin/:id", post(plugins_builtin))
        .route("/api/plugins/:id", patch(plugin_patch).delete(plugin_delete))
        .route("/api/plugins/:id/export", get(plugin_export))
        .route("/api/plugins/:id/files", get(plugin_files))
        .route(
            "/api/plugins/:id/file",
            get(plugin_file_get)
                .put(plugin_file_put)
                .delete(plugin_file_delete)
                .layer(DefaultBodyLimit::max(3 << 20)),
        )
        .route("/api/plugins/:id/settings", put(plugin_settings_put))
        .route("/api/plugins/:id/models", post(plugin_models_add))
        .route("/api/plugins/:id/models/:mid", delete(plugin_models_delete))
        .route("/api/tokens", get(tokens_get).put(tokens_put))
}

// ---------- plugins ----------

/// Installed plugins with their settings, dismissed built-ins and the download tokens.
async fn plugins_get(State(app): State<AppState>) -> Json<Value> {
    plugins::backfill_triggers(&app);
    Json(plugins::overview(&app))
}

#[derive(Deserialize, Default)]
struct InstallQuery {
    #[serde(default)]
    overwrite: Option<String>,
}

#[derive(Deserialize)]
struct UrlReq {
    url: String,
}

/// Install a plugin from a zip body, or from `{url}`. 409 when it is installed, unless
/// `?overwrite=1`.
async fn plugins_install(
    State(app): State<AppState>,
    Query(q): Query<InstallQuery>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let overwrite = matches!(q.overwrite.as_deref(), Some("1" | "true"));
    let is_json = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|ct| ct.starts_with("application/json"));
    let bytes = if is_json {
        let Ok(req) = serde_json::from_slice::<UrlReq>(&body) else { return bad("请求格式不对：要有 url").into_response() };
        match plugins::fetch_zip(&req.url).await {
            Ok(b) => b,
            Err(e) => return bad(e).into_response(),
        }
    } else {
        if body.len() > 50 << 20 {
            return bad("文件太大（上限 50 MB）").into_response();
        }
        body.to_vec()
    };
    let a = app.clone();
    match tokio::task::spawn_blocking(move || plugins::install_zip(&a, &bytes, overwrite)).await {
        Ok(Ok(i)) => {
            plugins::push(&app);
            app.log("info", format!("已{}插件「{}」{}", if i.replaced { "更新" } else { "安装" }, i.name, i.version));
            Json(json!({ "ok": true, "id": i.id, "name": i.name, "version": i.version, "replaced": i.replaced }))
                .into_response()
        }
        Ok(Err(plugins::InstallError::Invalid { error, problems })) => {
            (StatusCode::BAD_REQUEST, Json(json!({ "error": error, "problems": problems }))).into_response()
        }
        Ok(Err(plugins::InstallError::Exists { id, installed_version, new_version })) => (
            StatusCode::CONFLICT,
            Json(json!({
                "error": format!("已经装了插件「{id}」{installed_version}，要用 {new_version} 覆盖吗？"),
                "id": id,
                "installed_version": installed_version,
                "new_version": new_version,
            })),
        )
            .into_response(),
        Ok(Err(plugins::InstallError::Other(e))) => internal(e).into_response(),
        Err(e) => internal(e.to_string()).into_response(),
    }
}

/// Every held machine with its agent and the plugins deployed there.
async fn plugins_machines(State(app): State<AppState>) -> Json<Value> {
    Json(json!({ "machines": agent::machines(&app) }))
}

#[derive(Deserialize)]
struct DeployReq {
    account: String,
    session: String,
    plugin: String,
    /// A variant id; without it the machine decides.
    #[serde(default)]
    variant: Option<String>,
}

async fn plugins_deploy(State(app): State<AppState>, Json(req): Json<DeployReq>) -> ApiResult {
    let acct = find(&app, &req.account)?;
    let message = agent::deploy(&acct, &req.session, &req.plugin, req.variant.as_deref()).map_err(bad)?;
    Ok(Json(json!({ "message": message })))
}

#[derive(Deserialize)]
struct StopReq {
    account: String,
    session: String,
    plugin: String,
}

async fn plugins_stop(State(app): State<AppState>, Json(req): Json<StopReq>) -> ApiResult {
    let acct = find(&app, &req.account)?;
    let message = agent::stop(&acct, &req.session, &req.plugin).map_err(bad)?;
    Ok(Json(json!({ "message": message })))
}

#[derive(Deserialize)]
struct MachineReq {
    account: String,
    session: String,
}

async fn plugins_agent_restart(State(app): State<AppState>, Json(req): Json<MachineReq>) -> ApiResult {
    let acct = find(&app, &req.account)?;
    let message = agent::restart_agent(&acct, &req.session).map_err(bad)?;
    Ok(Json(json!({ "message": message })))
}

#[derive(Deserialize)]
struct PluginLogQuery {
    account: String,
    session: String,
    plugin: String,
}

/// A deployment's log kept by the panel, and the tails of its logs on the machine.
async fn plugins_log(State(app): State<AppState>, Query(q): Query<PluginLogQuery>) -> ApiResult {
    let acct = find(&app, &q.account)?;
    let panel = agent::panel_log(&acct, &q.session, &q.plugin);
    let machine = agent::machine_logs(&acct, &q.session, &q.plugin).await;
    Ok(Json(json!({ "panel": panel, "machine": machine })))
}

/// Install a built-in plugin, or update an installed one to its built-in version.
async fn plugins_builtin(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let (a, id2) = (app.clone(), id.clone());
    let version = tokio::task::spawn_blocking(move || plugins::install_builtin(&a, &id2))
        .await
        .map_err(|e| internal(e.to_string()))?
        .map_err(bad)?;
    plugins::push(&app);
    app.log("info", format!("已安装内置插件 {id}（版本 {version}）"));
    Ok(Json(json!({ "ok": true, "version": version })))
}

fn still_deployed() -> ApiError {
    ApiError(StatusCode::CONFLICT, "先在机器上停止它".into())
}

#[derive(Deserialize)]
struct EnabledReq {
    enabled: bool,
}

async fn plugin_patch(State(app): State<AppState>, Path(id): Path<String>, Json(req): Json<EnabledReq>) -> ApiResult {
    if agent::running_anywhere(&app, &id) {
        return Err(still_deployed());
    }
    plugins::set_enabled(&app, &id, req.enabled).map_err(bad)?;
    plugins::push(&app);
    app.log("info", format!("已{}插件 {id}", if req.enabled { "启用" } else { "停用" }));
    Ok(Json(json!({ "ok": true })))
}

async fn plugin_delete(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    if agent::running_anywhere(&app, &id) {
        return Err(still_deployed());
    }
    let name = plugins::get(&app, &id).map(|i| i.name()).unwrap_or_else(|| id.clone());
    let a = app.clone();
    tokio::task::spawn_blocking(move || plugins::delete_plugin(&a, &id))
        .await
        .map_err(|e| internal(e.to_string()))?
        .map_err(bad)?;
    plugins::push(&app);
    app.log("info", format!("已删除插件「{name}」"));
    Ok(Json(json!({ "ok": true })))
}

/// The plugin as a zip with a top-level `<id>/` folder.
async fn plugin_export(State(app): State<AppState>, Path(id): Path<String>) -> Response {
    match tokio::task::spawn_blocking(move || plugins::export_zip(&app, &id)).await {
        Ok(Ok((bytes, name))) => (
            [
                (header::CONTENT_TYPE, "application/zip".to_string()),
                (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{name}\"")),
                (header::CACHE_CONTROL, "no-store".to_string()),
            ],
            bytes,
        )
            .into_response(),
        Ok(Err(e)) => bad(e).into_response(),
        Err(e) => internal(e.to_string()).into_response(),
    }
}

async fn plugin_files(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let files = tokio::task::spawn_blocking(move || plugins::list_files(&app, &id))
        .await
        .map_err(|e| internal(e.to_string()))?
        .map_err(bad)?;
    Ok(Json(json!(files)))
}

#[derive(Deserialize)]
struct FilePathQuery {
    path: String,
}

async fn plugin_file_get(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<FilePathQuery>,
) -> Response {
    match tokio::task::spawn_blocking(move || plugins::read_file(&app, &id, &q.path)).await {
        Ok(Ok(text)) => ([(header::CONTENT_TYPE, "text/plain; charset=utf-8"), NO_CACHE], text).into_response(),
        Ok(Err(e)) => bad(e).into_response(),
        Err(e) => internal(e.to_string()).into_response(),
    }
}

/// Save a text file of a plugin; an invalid plugin.yaml is not saved (400 with its problems).
async fn plugin_file_put(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<FilePathQuery>,
    body: Bytes,
) -> Response {
    let a = app.clone();
    match tokio::task::spawn_blocking(move || plugins::write_file(&a, &id, &q.path, &body)).await {
        Ok(Ok(())) => {
            plugins::push(&app);
            Json(json!({ "ok": true })).into_response()
        }
        Ok(Err(plugins::SaveError::Invalid { error, problems })) => {
            (StatusCode::BAD_REQUEST, Json(json!({ "error": error, "problems": problems }))).into_response()
        }
        Ok(Err(plugins::SaveError::Other(e))) => bad(e).into_response(),
        Err(e) => internal(e.to_string()).into_response(),
    }
}

async fn plugin_file_delete(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<FilePathQuery>,
) -> ApiResult {
    let a = app.clone();
    tokio::task::spawn_blocking(move || plugins::delete_file(&a, &id, &q.path))
        .await
        .map_err(|e| internal(e.to_string()))?
        .map_err(bad)?;
    plugins::push(&app);
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct SettingsReq {
    values: Map<String, Value>,
}

async fn plugin_settings_put(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<SettingsReq>,
) -> ApiResult {
    let live = plugins::put_settings(&app, &id, req.values).map_err(bad)?;
    if live {
        agent::live_changed(&app, &id);
    }
    plugins::push(&app);
    Ok(Json(json!({ "plugin": plugins::plugin_view(&app, &id) })))
}

#[derive(Deserialize)]
struct ModelReq {
    /// The `models` setting.
    setting: String,
    url: String,
    /// A folder choice of the setting; empty = guessed or the setting's default.
    #[serde(default)]
    folder: String,
}

async fn plugin_models_add(State(app): State<AppState>, Path(id): Path<String>, Json(req): Json<ModelReq>) -> ApiResult {
    let model = plugins::add_model(&app, &id, &req.setting, &req.url, &req.folder).await.map_err(bad)?;
    agent::live_changed(&app, &id);
    plugins::push(&app);
    app.log("info", format!("已添加模型：{}（放到 {}）", model.name, model.folder));
    Ok(Json(json!({ "model": model })))
}

#[derive(Deserialize)]
struct SettingQuery {
    setting: String,
}

async fn plugin_models_delete(
    State(app): State<AppState>,
    Path((id, mid)): Path<(String, String)>,
    Query(q): Query<SettingQuery>,
) -> ApiResult {
    let removed = plugins::remove_model(&app, &id, &q.setting, &mid).map_err(bad)?;
    if removed {
        agent::live_changed(&app, &id);
        plugins::push(&app);
    }
    Ok(Json(json!({ "removed": removed })))
}

// ---------- download tokens (shared by the plugins that declare them) ----------

async fn tokens_get(State(app): State<AppState>) -> Json<Value> {
    Json(plugins::tokens_view(&app))
}

#[derive(Deserialize)]
struct TokensReq {
    #[serde(default)]
    civitai: Option<String>,
    #[serde(default)]
    huggingface: Option<String>,
}

async fn tokens_put(State(app): State<AppState>, Json(req): Json<TokensReq>) -> ApiResult {
    let view = plugins::put_tokens(&app, req.huggingface, req.civitai).map_err(bad)?;
    plugins::push(&app);
    app.log("info", "已更新下载令牌");
    Ok(Json(view))
}
