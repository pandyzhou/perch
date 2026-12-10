use std::{convert::Infallible, sync::LazyLock, time::Duration};

use axum::{
    body::Bytes,
    extract::{Path, Query, Request, State},
    http::{header, HeaderMap, Method, StatusCode},
    middleware::{self, Next},
    response::{
        sse::{Event, KeepAlive, Sse},
        Html, IntoResponse, Response,
    },
    routing::{any, get, patch, post, put},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio_stream::{wrappers::BroadcastStream, StreamExt};

use crate::{
    auth, colab,
    config::{AuthMode, Config, ProbeConfig, WebhookConfig, GPU_MODELS, TPU_MODELS},
    exec, grabber, mcp, metrics, notify, oauth, probe,
    state::{Acct, AppState},
    usage,
};

const INDEX_HTML: &str = include_str!("../static/index.html");
const APP_JS: &str = include_str!("../static/app.js");
const STYLE_CSS: &str = include_str!("../static/style.css");

/// Fingerprint of the page code. Open tabs compare it with their own copy and
/// reload when the container has been updated.
static ASSET_VERSION: LazyLock<String> = LazyLock::new(|| {
    let mut h = Sha256::new();
    h.update(env!("CARGO_PKG_VERSION"));
    h.update(INDEX_HTML);
    h.update(APP_JS);
    h.update(STYLE_CSS);
    h.finalize().iter().take(6).map(|b| format!("{b:02x}")).collect()
});
static INDEX_RENDERED: LazyLock<String> =
    LazyLock::new(|| INDEX_HTML.replace("__ASSET_VERSION__", &ASSET_VERSION));
/// Changes on every process start, so tabs know the log ids started over.
static BOOT_ID: LazyLock<String> = LazyLock::new(|| auth::random_token(12));

const NO_CACHE: (header::HeaderName, &str) = (header::CACHE_CONTROL, "no-cache");

pub struct ApiError(StatusCode, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

fn bad(msg: impl Into<String>) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, msg.into())
}

fn internal(msg: impl Into<String>) -> ApiError {
    ApiError(StatusCode::INTERNAL_SERVER_ERROR, msg.into())
}

type ApiResult = Result<Json<Value>, ApiError>;

fn find(app: &AppState, id: &str) -> Result<Acct, ApiError> {
    app.acct(id).ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "账号不存在".into()))
}

pub fn router(app: AppState) -> Router {
    let protected = Router::new()
        .route("/api/status", get(get_status))
        .route("/api/logs", get(get_logs))
        .route("/api/events", get(events))
        .route("/api/meta", get(get_meta))
        .route("/api/webhook", get(get_webhook).put(put_webhook))
        .route("/api/webhook/test", post(webhook_test))
        .route("/api/accounts", get(list_accounts).post(create_account))
        .route("/api/accounts/:id", patch(rename_account).delete(delete_account))
        .route("/api/accounts/:id/config", get(get_config).put(put_config))
        .route("/api/accounts/:id/task/start", post(task_start))
        .route("/api/accounts/:id/task/stop", post(task_stop))
        .route("/api/accounts/:id/held/release", post(held_release))
        .route("/api/accounts/:id/sessions", get(list_sessions))
        .route("/api/accounts/:id/sessions/stop", post(stop_session))
        .route("/api/usage", get(get_usage))
        .route("/api/usage/settings", put(put_usage_settings))
        .route("/api/accounts/:id/usage/refresh", post(refresh_usage))
        .route("/api/accounts/:id/credentials", get(cred_info))
        .route("/api/accounts/:id/credentials/mode", post(cred_mode))
        .route("/api/accounts/:id/credentials/adc", post(adc_upload).delete(adc_delete))
        .route("/api/accounts/:id/credentials/test", post(cred_test))
        .route("/api/accounts/:id/credentials/logout", post(cred_logout))
        .route("/api/accounts/:id/oauth", get(oauth_status))
        .route("/api/accounts/:id/oauth/start", post(oauth_start))
        .route("/api/accounts/:id/oauth/code", post(oauth_code))
        .route("/api/accounts/:id/oauth/cancel", post(oauth_cancel))
        .route("/api/accounts/:id/exec", get(exec_get).post(exec_start))
        .route("/api/accounts/:id/exec/cancel", post(exec_cancel))
        .route("/api/accounts/:id/kernel/restart", post(kernel_restart))
        .route("/api/accounts/:id/probe", get(probe_get))
        .route("/api/accounts/:id/metrics", get(metrics_get).delete(metrics_delete))
        .route("/api/accounts/:id/probe/install", post(probe_install))
        .route("/api/accounts/:id/probe/external", post(probe_external))
        .route("/api/accounts/:id/probe/stop", post(probe_stop))
        .route("/api/probe/settings", get(probe_settings_get).put(probe_settings_put))
        .route("/api/mcp", get(mcp_get).put(mcp_put))
        .route("/api/mcp/token", post(mcp_new_token))
        .route_layer(middleware::from_fn_with_state(app.clone(), require_auth));

    Router::new()
        .route("/", get(|| async { ([NO_CACHE], Html(INDEX_RENDERED.as_str())) }))
        .route(
            "/app.js",
            get(|| async {
                ([(header::CONTENT_TYPE, "application/javascript; charset=utf-8"), NO_CACHE], APP_JS)
            }),
        )
        .route(
            "/style.css",
            get(|| async { ([(header::CONTENT_TYPE, "text/css; charset=utf-8"), NO_CACHE], STYLE_CSS) }),
        )
        .route("/fonts/:name", get(font_file))
        .route("/api/login", post(login))
        .route("/api/logout", post(logout))
        .route("/api/me", get(me))
        // MCP for AI clients: token auth (header or URL), not the panel cookie
        // reports from monitoring probes on held machines (per-machine bearer token)
        .route("/api/probe", post(probe_report))
        .route("/mcp", any(mcp_endpoint))
        .route("/mcp/:token", any(mcp_endpoint_token))
        .merge(protected)
        .with_state(app)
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

async fn require_auth(State(app): State<AppState>, req: Request, next: Next) -> Response {
    if auth::is_logged_in(&app, req.headers()) {
        next.run(req).await
    } else {
        ApiError(StatusCode::UNAUTHORIZED, "未登录".into()).into_response()
    }
}

// ---------- login ----------

#[derive(Deserialize)]
struct LoginReq {
    username: String,
    password: String,
}

async fn login(State(app): State<AppState>, Json(req): Json<LoginReq>) -> Response {
    if auth::check_credentials(&app, &req.username, &req.password) {
        let token = auth::create_session(&app);
        let cookie = auth::cookie_header(&token, auth::SESSION_TTL.as_secs());
        ([(header::SET_COOKIE, cookie)], Json(json!({ "ok": true }))).into_response()
    } else {
        tokio::time::sleep(Duration::from_secs(1)).await;
        app.log("warn", "面板登录失败：用户名或密码错误");
        ApiError(StatusCode::UNAUTHORIZED, "用户名或密码错误".into()).into_response()
    }
}

async fn logout(State(app): State<AppState>, headers: HeaderMap) -> Response {
    auth::remove_session(&app, &headers);
    ([(header::SET_COOKIE, auth::cookie_header("", 0))], Json(json!({ "ok": true }))).into_response()
}

async fn me(State(app): State<AppState>, headers: HeaderMap) -> Response {
    if auth::is_logged_in(&app, &headers) {
        Json(json!({ "user": app.admin_user })).into_response()
    } else {
        ApiError(StatusCode::UNAUTHORIZED, "未登录".into()).into_response()
    }
}

// ---------- status / logs / events ----------

async fn get_status(State(app): State<AppState>) -> Json<Value> {
    let mut list = Vec::new();
    for acct in app.all_accts() {
        let running = grabber::is_running(&acct).await;
        list.push(json!({ "account": acct.id(), "status": acct.status(), "running": running }));
    }
    Json(json!({ "accounts": list, "version": ASSET_VERSION.as_str() }))
}

async fn get_logs(State(app): State<AppState>) -> Json<Value> {
    Json(json!({ "logs": app.logs() }))
}

async fn events(State(app): State<AppState>) -> impl IntoResponse {
    let hello = Event::default()
        .event("hello")
        .data(json!({ "version": ASSET_VERSION.as_str(), "boot": BOOT_ID.as_str() }).to_string());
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

// ---------- accounts ----------

async fn list_accounts(State(app): State<AppState>) -> Json<Value> {
    Json(app.accounts_json())
}

#[derive(Deserialize)]
struct NameReq {
    name: String,
}

async fn create_account(State(app): State<AppState>, Json(req): Json<NameReq>) -> ApiResult {
    let acct = app.create_account(&req.name).map_err(bad)?;
    Ok(Json(json!({ "id": acct.id(), "accounts": app.accounts_json() })))
}

async fn rename_account(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<NameReq>,
) -> ApiResult {
    find(&app, &id)?;
    app.rename_account(&id, &req.name).map_err(bad)?;
    Ok(Json(json!({ "accounts": app.accounts_json() })))
}

async fn delete_account(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    find(&app, &id)?;
    app.delete_account(&id).await.map_err(bad)?;
    Ok(Json(json!({ "accounts": app.accounts_json() })))
}

// ---------- per-account task config ----------

async fn get_config(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    Ok(Json(json!(acct.config())))
}

async fn put_config(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(mut cfg): Json<Config>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    cfg.validate().map_err(bad)?;
    acct.update_config(move |c| {
        // the auth mode is managed on the credentials page
        let auth_mode = c.auth_mode;
        *c = cfg;
        c.auth_mode = auth_mode;
        Ok(())
    })
    .map_err(internal)?;
    acct.log("info", "配置已保存");
    Ok(Json(json!(acct.config())))
}

// ---------- shared notification settings ----------

async fn get_webhook(State(app): State<AppState>) -> Json<Value> {
    Json(json!(app.webhook()))
}

async fn put_webhook(State(app): State<AppState>, Json(mut wh): Json<WebhookConfig>) -> ApiResult {
    wh.validate().map_err(bad)?;
    app.update_config(move |c| {
        c.webhook = wh;
        Ok(())
    })
    .map_err(internal)?;
    app.log("info", "通知设置已保存");
    Ok(Json(json!(app.webhook())))
}

async fn webhook_test(State(app): State<AppState>) -> ApiResult {
    let code = notify::send(&app, "测试", "test", "🔔 Colab Grabber 测试通知", None)
        .await
        .map_err(bad)?;
    Ok(Json(json!({ "ok": true, "http_status": code })))
}

// ---------- task ----------

async fn task_start(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    grabber::start(&acct).await.map_err(bad)?;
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
    force: bool,
}

async fn held_release(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<ReleaseReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let msg = grabber::release(&acct, req.force).await.map_err(bad)?;
    Ok(Json(json!({ "ok": true, "message": msg })))
}

// ---------- sessions ----------

fn cli_json(out: &colab::CliOutput) -> Value {
    json!({ "ok": out.ok(), "output": out.combined(), "summary": out.summary() })
}

async fn list_sessions(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let out = colab::simple(&acct, &["sessions"], 90).await.map_err(|e| internal(format!("{e:#}")))?;
    Ok(Json(cli_json(&out)))
}

#[derive(Deserialize)]
struct StopSessionReq {
    name: String,
}

async fn stop_session(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<StopSessionReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let name = req.name.trim();
    if !colab::valid_session_name(name) {
        return Err(bad("会话名不合法"));
    }
    if acct.status().held.as_ref().map(|h| h.name == name).unwrap_or(false) {
        return Err(bad("这是当前持有的机器，请在「状态」页点「释放机器」"));
    }
    let out = colab::simple(&acct, &["stop", "-s", name], 120)
        .await
        .map_err(|e| internal(format!("{e:#}")))?;
    if out.ok() {
        acct.log("info", format!("已停止会话 {name}"));
    }
    Ok(Json(cli_json(&out)))
}

// ---------- compute units ----------

async fn get_usage(State(app): State<AppState>) -> Json<Value> {
    let list: Vec<Value> = app
        .all_accts()
        .iter()
        .map(|a| json!({ "account": a.id(), "usage": a.usage() }))
        .collect();
    Json(json!({ "interval_mins": app.usage_interval_mins(), "accounts": list }))
}

#[derive(Deserialize)]
struct UsageSettingsReq {
    interval_mins: u64,
}

async fn put_usage_settings(State(app): State<AppState>, Json(req): Json<UsageSettingsReq>) -> ApiResult {
    let mins = req.interval_mins;
    if mins > 240 {
        return Err(bad("刷新间隔不能超过 240 分钟"));
    }
    app.update_config(|c| {
        c.usage_interval_mins = mins;
        Ok(())
    })
    .map_err(internal)?;
    app.usage_wakeup.notify_one();
    app.log("info", if mins == 0 { "已关闭计算单元自动刷新".to_string() } else { format!("计算单元每 {mins} 分钟自动刷新") });
    Ok(Json(json!({ "interval_mins": mins })))
}

async fn refresh_usage(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let info = usage::refresh(&acct).await;
    Ok(Json(json!({ "usage": info })))
}

// ---------- credentials ----------

async fn cred_info(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let adc: Option<Value> = std::fs::read_to_string(acct.adc_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let adc_info = adc.map(|v| {
        json!({
            "type": v.get("type").and_then(Value::as_str).unwrap_or("unknown"),
            "account": v.get("client_email")
                .or_else(|| v.get("account"))
                .and_then(Value::as_str)
                .unwrap_or(""),
        })
    });
    Ok(Json(json!({ "auth_mode": acct.config().auth_mode, "adc": adc_info })))
}

fn set_auth_mode(acct: &Acct, mode: AuthMode) -> Result<(), ApiError> {
    acct.update_config(|c| {
        c.auth_mode = mode;
        Ok(())
    })
    .map_err(internal)?;
    acct.app.broadcast_accounts();
    Ok(())
}

#[derive(Deserialize)]
struct ModeReq {
    mode: AuthMode,
}

async fn cred_mode(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<ModeReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    if req.mode == AuthMode::Adc && !acct.adc_path().exists() {
        return Err(bad("还没有上传 ADC 凭证文件"));
    }
    set_auth_mode(&acct, req.mode)?;
    acct.log("info", format!("认证方式已切换为 {:?}", req.mode));
    usage::refresh_soon(&acct);
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct AdcReq {
    content: String,
}

async fn adc_upload(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<AdcReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    if req.content.len() > 64 * 1024 {
        return Err(bad("文件过大"));
    }
    let v: Value = serde_json::from_str(&req.content).map_err(|e| bad(format!("不是合法的 JSON：{e}")))?;
    let kind = v.get("type").and_then(Value::as_str).unwrap_or("");
    if !matches!(kind, "authorized_user" | "service_account" | "external_account" | "impersonated_service_account") {
        return Err(bad("看起来不是 ADC 凭证文件（缺少 type 字段或类型不支持）"));
    }
    let _ = std::fs::create_dir_all(acct.home());
    let path = acct.adc_path();
    std::fs::write(&path, &req.content).map_err(|e| internal(format!("写入失败：{e}")))?;
    crate::state::restrict_permissions(&path);
    set_auth_mode(&acct, AuthMode::Adc)?;
    acct.log("info", format!("已上传 ADC 凭证（{kind}），认证方式切换为 ADC"));
    usage::refresh_soon(&acct);
    Ok(Json(json!({ "ok": true, "type": kind })))
}

async fn adc_delete(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let path = acct.adc_path();
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| internal(format!("删除失败：{e}")))?;
    }
    if acct.config().auth_mode == AuthMode::Adc {
        set_auth_mode(&acct, AuthMode::Oauth2)?;
    }
    acct.log("info", "已删除 ADC 凭证");
    usage::refresh_soon(&acct);
    Ok(Json(json!({ "ok": true })))
}

async fn cred_test(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let out = colab::simple(&acct, &["usage"], 60).await.map_err(|e| internal(format!("{e:#}")))?;
    usage::store(&acct, usage::from_output(&out));
    let mut v = cli_json(&out);
    v["auth_required"] = json!(out.auth_required());
    Ok(Json(v))
}

async fn cred_logout(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    oauth::cancel(&acct).await;
    let out = colab::simple(&acct, &["logout"], 60).await.map_err(|e| internal(format!("{e:#}")))?;
    acct.log("info", "已执行 colab logout");
    usage::refresh_soon(&acct);
    Ok(Json(cli_json(&out)))
}

// ---------- oauth ----------

async fn oauth_status(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let flow = oauth::status(&acct).await;
    Ok(Json(json!({ "flow": flow })))
}

async fn oauth_start(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let snap = oauth::start(&acct).await.map_err(bad)?;
    Ok(Json(json!({ "flow": snap })))
}

#[derive(Deserialize)]
struct CodeReq {
    code: String,
}

async fn oauth_code(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<CodeReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let snap = oauth::submit_code(&acct, &req.code).await.map_err(bad)?;
    if snap.success == Some(true) {
        if acct.config().auth_mode != AuthMode::Oauth2 {
            set_auth_mode(&acct, AuthMode::Oauth2)?;
            acct.log("info", "认证方式已切换为 OAuth2");
        }
        usage::refresh_soon(&acct);
    }
    Ok(Json(json!({ "flow": snap })))
}

async fn oauth_cancel(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    oauth::cancel(&acct).await;
    Ok(Json(json!({ "ok": true })))
}

// ---------- terminal ----------

async fn exec_get(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    Ok(Json(json!({ "exec": exec::snapshot(&acct) })))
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
}

async fn exec_start(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<ExecReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let (run_id, _done) = exec::start(&acct, &req.code, req.lang, req.timeout_secs, "web").map_err(bad)?;
    Ok(Json(json!({ "run_id": run_id, "exec": exec::snapshot(&acct) })))
}

async fn exec_cancel(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    Ok(Json(json!({ "cancelled": exec::cancel(&acct) })))
}

async fn kernel_restart(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let held = acct.status().held.ok_or_else(|| bad("这个账号当前没有持有的机器"))?;
    let out = colab::simple(&acct, &["restart-kernel", "-s", held.name.as_str()], 120)
        .await
        .map_err(|e| internal(format!("{e:#}")))?;
    if out.ok() {
        acct.log("info", format!("已重启 {} 的内核", held.name));
    }
    Ok(Json(cli_json(&out)))
}

// ---------- MCP settings (panel) ----------

fn mcp_settings_json(app: &AppState) -> Value {
    let c = app.mcp_config();
    json!({
        "enabled": c.enabled,
        "has_token": !c.token_hash.is_empty(),
        "allow_query": c.allow_query,
        "allow_control": c.allow_control,
        "allow_exec": c.allow_exec,
        "allow_config": c.allow_config,
    })
}

async fn mcp_get(State(app): State<AppState>) -> Json<Value> {
    Json(mcp_settings_json(&app))
}

#[derive(Deserialize)]
struct McpSettingsReq {
    enabled: bool,
    allow_query: bool,
    allow_control: bool,
    allow_exec: bool,
    allow_config: bool,
}

async fn mcp_put(State(app): State<AppState>, Json(req): Json<McpSettingsReq>) -> ApiResult {
    let was_enabled = app.mcp_config().enabled;
    app.update_config(|c| {
        if req.enabled && c.mcp.token_hash.is_empty() {
            return Err("请先生成访问令牌".into());
        }
        c.mcp.enabled = req.enabled;
        c.mcp.allow_query = req.allow_query;
        c.mcp.allow_control = req.allow_control;
        c.mcp.allow_exec = req.allow_exec;
        c.mcp.allow_config = req.allow_config;
        Ok(())
    })
    .map_err(bad)?;
    if was_enabled != req.enabled {
        app.log("info", if req.enabled { "MCP 服务已启用" } else { "MCP 服务已关闭" });
    } else {
        app.log("info", "MCP 权限已更新");
    }
    Ok(Json(mcp_settings_json(&app)))
}

async fn mcp_new_token(State(app): State<AppState>) -> ApiResult {
    let token = format!("cgm_{}", auth::random_token(40));
    let hash = auth::sha256_hex(token.as_bytes());
    app.update_config(move |c| {
        c.mcp.token_hash = hash;
        c.mcp.enabled = true;
        Ok(())
    })
    .map_err(internal)?;
    app.log("info", "已生成新的 MCP 访问令牌，旧令牌已失效");
    Ok(Json(json!({ "token": token, "settings": mcp_settings_json(&app) })))
}

// ---------- MCP endpoint (AI clients) ----------

async fn mcp_endpoint(State(app): State<AppState>, method: Method, headers: HeaderMap, body: Bytes) -> Response {
    mcp_serve(&app, method, &headers, None, &body).await
}

async fn mcp_endpoint_token(
    State(app): State<AppState>,
    Path(token): Path<String>,
    method: Method,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    mcp_serve(&app, method, &headers, Some(token), &body).await
}

async fn mcp_serve(
    app: &AppState,
    method: Method,
    headers: &HeaderMap,
    path_token: Option<String>,
    body: &[u8],
) -> Response {
    let cfg = app.mcp_config();
    if !cfg.enabled || cfg.token_hash.is_empty() {
        return ApiError(StatusCode::NOT_FOUND, "MCP 服务未启用".into()).into_response();
    }
    // browsers on other sites must not drive the endpoint (DNS-rebinding protection)
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok());
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok());
    if let (Some(origin), Some(host)) = (origin, host) {
        let origin_host = origin.split("://").nth(1).unwrap_or(origin);
        if origin_host != host {
            return ApiError(StatusCode::FORBIDDEN, "不允许的 Origin".into()).into_response();
        }
    }
    let token = path_token.or_else(|| {
        headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.strip_prefix("Bearer ").or_else(|| s.strip_prefix("bearer ")))
            .map(|s| s.trim().to_string())
    });
    let authorized = token
        .map(|t| auth::ct_eq(auth::sha256_hex(t.as_bytes()).as_bytes(), cfg.token_hash.as_bytes()))
        .unwrap_or(false);
    if !authorized {
        tokio::time::sleep(Duration::from_secs(1)).await;
        return (
            [(header::WWW_AUTHENTICATE, "Bearer")],
            ApiError(StatusCode::UNAUTHORIZED, "MCP 令牌无效".into()),
        )
            .into_response();
    }
    if method != Method::POST {
        // no server-initiated stream and no sessions: JSON responses to POST only
        return ([(header::ALLOW, "POST")], StatusCode::METHOD_NOT_ALLOWED).into_response();
    }
    match mcp::handle_body(app, body).await {
        Some(v) => ([(header::CONTENT_TYPE, "application/json")], v.to_string()).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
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

async fn probe_install(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let msg = probe::install(&acct).await.map_err(bad)?;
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
