use std::{convert::Infallible, sync::LazyLock, time::Duration};

use axum::{
    extract::{Path, Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{
        sse::{Event, KeepAlive, Sse},
        Html, IntoResponse, Response,
    },
    routing::{get, patch, post, put},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio_stream::{wrappers::BroadcastStream, StreamExt};

use crate::{
    auth, colab,
    config::{AuthMode, Config, WebhookConfig, GPU_MODELS, TPU_MODELS},
    grabber, notify, oauth,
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
