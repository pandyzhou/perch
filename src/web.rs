use std::{convert::Infallible, sync::LazyLock, time::Duration};

use axum::{
    extract::{Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{
        sse::{Event, KeepAlive, Sse},
        Html, IntoResponse, Response,
    },
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio_stream::{wrappers::BroadcastStream, StreamExt};

use crate::{
    auth, colab,
    config::{AuthMode, Config, GPU_MODELS, TPU_MODELS},
    grabber, notify, oauth,
    state::AppState,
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

pub fn router(app: AppState) -> Router {
    let protected = Router::new()
        .route("/api/status", get(get_status))
        .route("/api/logs", get(get_logs))
        .route("/api/events", get(events))
        .route("/api/meta", get(get_meta))
        .route("/api/config", get(get_config).put(put_config))
        .route("/api/task/start", post(task_start))
        .route("/api/task/stop", post(task_stop))
        .route("/api/held/release", post(held_release))
        .route("/api/sessions", get(list_sessions))
        .route("/api/sessions/stop", post(stop_session))
        .route("/api/usage", get(usage))
        .route("/api/credentials", get(cred_info))
        .route("/api/credentials/mode", post(cred_mode))
        .route("/api/credentials/adc", post(adc_upload).delete(adc_delete))
        .route("/api/credentials/test", post(cred_test))
        .route("/api/credentials/logout", post(cred_logout))
        .route("/api/oauth", get(oauth_status))
        .route("/api/oauth/start", post(oauth_start))
        .route("/api/oauth/code", post(oauth_code))
        .route("/api/oauth/cancel", post(oauth_cancel))
        .route("/api/webhook/test", post(webhook_test))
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
async fn font_file(axum::extract::Path(name): axum::extract::Path<String>) -> Response {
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
    let running = grabber::is_running(&app).await;
    Json(json!({ "status": app.status(), "running": running, "version": ASSET_VERSION.as_str() }))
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
    let version = match colab::simple(&app, &["version"], 30).await {
        Ok(out) if out.ok() => out.stdout.trim().to_string(),
        Ok(out) => format!("获取失败：{}", out.summary()),
        Err(e) => format!("{e:#}"),
    };
    Json(json!({ "gpu_models": GPU_MODELS, "tpu_models": TPU_MODELS, "cli_version": version }))
}

// ---------- config ----------

async fn get_config(State(app): State<AppState>) -> Json<Value> {
    Json(json!(app.config()))
}

async fn put_config(State(app): State<AppState>, Json(mut cfg): Json<Config>) -> ApiResult {
    cfg.validate().map_err(bad)?;
    // auth mode is managed on the credentials page
    cfg.auth_mode = app.config().auth_mode;
    app.set_config(cfg.clone()).map_err(|e| internal(format!("保存配置失败：{e}")))?;
    app.log("info", "配置已保存");
    Ok(Json(json!(cfg)))
}

// ---------- task ----------

async fn task_start(State(app): State<AppState>) -> ApiResult {
    grabber::start(&app).await.map_err(bad)?;
    Ok(Json(json!({ "ok": true })))
}

async fn task_stop(State(app): State<AppState>) -> ApiResult {
    let stopped = grabber::stop(&app).await;
    Ok(Json(json!({ "ok": true, "stopped": stopped })))
}

#[derive(Deserialize)]
struct ReleaseReq {
    #[serde(default)]
    force: bool,
}

async fn held_release(State(app): State<AppState>, Json(req): Json<ReleaseReq>) -> ApiResult {
    let msg = grabber::release(&app, req.force).await.map_err(bad)?;
    Ok(Json(json!({ "ok": true, "message": msg })))
}

// ---------- sessions ----------

fn cli_json(out: &colab::CliOutput) -> Value {
    json!({ "ok": out.ok(), "output": out.combined(), "summary": out.summary() })
}

async fn list_sessions(State(app): State<AppState>) -> ApiResult {
    let out = colab::simple(&app, &["sessions"], 90).await.map_err(|e| internal(format!("{e:#}")))?;
    Ok(Json(cli_json(&out)))
}

#[derive(Deserialize)]
struct StopSessionReq {
    name: String,
}

async fn stop_session(State(app): State<AppState>, Json(req): Json<StopSessionReq>) -> ApiResult {
    let name = req.name.trim();
    if !colab::valid_session_name(name) {
        return Err(bad("会话名不合法"));
    }
    if app.status().held.as_ref().map(|h| h.name == name).unwrap_or(false) {
        return Err(bad("这是当前持有的机器，请在「状态」页点「释放机器」"));
    }
    let out = colab::simple(&app, &["stop", "-s", name], 120)
        .await
        .map_err(|e| internal(format!("{e:#}")))?;
    if out.ok() {
        app.log("info", format!("已停止会话 {name}"));
    }
    Ok(Json(cli_json(&out)))
}

async fn usage(State(app): State<AppState>) -> ApiResult {
    let out = colab::simple(&app, &["usage"], 60).await.map_err(|e| internal(format!("{e:#}")))?;
    Ok(Json(cli_json(&out)))
}

// ---------- credentials ----------

async fn cred_info(State(app): State<AppState>) -> Json<Value> {
    let path = colab::adc_path(&app);
    let adc: Option<Value> = std::fs::read_to_string(&path)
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
    Json(json!({ "auth_mode": app.config().auth_mode, "adc": adc_info }))
}

#[derive(Deserialize)]
struct ModeReq {
    mode: AuthMode,
}

async fn cred_mode(State(app): State<AppState>, Json(req): Json<ModeReq>) -> ApiResult {
    if req.mode == AuthMode::Adc && !colab::adc_path(&app).exists() {
        return Err(bad("还没有上传 ADC 凭证文件"));
    }
    let mut cfg = app.config();
    cfg.auth_mode = req.mode;
    app.set_config(cfg).map_err(|e| internal(format!("保存失败：{e}")))?;
    app.log("info", format!("认证方式已切换为 {:?}", req.mode));
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct AdcReq {
    content: String,
}

async fn adc_upload(State(app): State<AppState>, Json(req): Json<AdcReq>) -> ApiResult {
    if req.content.len() > 64 * 1024 {
        return Err(bad("文件过大"));
    }
    let v: Value = serde_json::from_str(&req.content).map_err(|e| bad(format!("不是合法的 JSON：{e}")))?;
    let kind = v.get("type").and_then(Value::as_str).unwrap_or("");
    if !matches!(kind, "authorized_user" | "service_account" | "external_account" | "impersonated_service_account") {
        return Err(bad("看起来不是 ADC 凭证文件（缺少 type 字段或类型不支持）"));
    }
    let path = colab::adc_path(&app);
    std::fs::write(&path, &req.content).map_err(|e| internal(format!("写入失败：{e}")))?;
    crate::state::restrict_permissions(&path);
    let mut cfg = app.config();
    cfg.auth_mode = AuthMode::Adc;
    app.set_config(cfg).map_err(|e| internal(format!("保存失败：{e}")))?;
    app.log("info", format!("已上传 ADC 凭证（{kind}），认证方式切换为 ADC"));
    Ok(Json(json!({ "ok": true, "type": kind })))
}

async fn adc_delete(State(app): State<AppState>) -> ApiResult {
    let path = colab::adc_path(&app);
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| internal(format!("删除失败：{e}")))?;
    }
    let mut cfg = app.config();
    if cfg.auth_mode == AuthMode::Adc {
        cfg.auth_mode = AuthMode::Oauth2;
        app.set_config(cfg).map_err(|e| internal(format!("保存失败：{e}")))?;
    }
    app.log("info", "已删除 ADC 凭证");
    Ok(Json(json!({ "ok": true })))
}

async fn cred_test(State(app): State<AppState>) -> ApiResult {
    let out = colab::simple(&app, &["usage"], 60).await.map_err(|e| internal(format!("{e:#}")))?;
    let mut v = cli_json(&out);
    v["auth_required"] = json!(out.auth_required());
    Ok(Json(v))
}

async fn cred_logout(State(app): State<AppState>) -> ApiResult {
    oauth::cancel(&app).await;
    let out = colab::simple(&app, &["logout"], 60).await.map_err(|e| internal(format!("{e:#}")))?;
    app.log("info", "已执行 colab logout");
    Ok(Json(cli_json(&out)))
}

// ---------- oauth ----------

async fn oauth_status(State(app): State<AppState>) -> Json<Value> {
    let flow = oauth::status(&app).await;
    Json(json!({ "flow": flow }))
}

async fn oauth_start(State(app): State<AppState>) -> ApiResult {
    let snap = oauth::start(&app).await.map_err(bad)?;
    Ok(Json(json!({ "flow": snap })))
}

#[derive(Deserialize)]
struct CodeReq {
    code: String,
}

async fn oauth_code(State(app): State<AppState>, Json(req): Json<CodeReq>) -> ApiResult {
    let snap = oauth::submit_code(&app, &req.code).await.map_err(bad)?;
    if snap.success == Some(true) {
        let mut cfg = app.config();
        if cfg.auth_mode != AuthMode::Oauth2 {
            cfg.auth_mode = AuthMode::Oauth2;
            app.set_config(cfg).map_err(|e| internal(format!("保存失败：{e}")))?;
            app.log("info", "认证方式已切换为 OAuth2");
        }
    }
    Ok(Json(json!({ "flow": snap })))
}

async fn oauth_cancel(State(app): State<AppState>) -> ApiResult {
    oauth::cancel(&app).await;
    Ok(Json(json!({ "ok": true })))
}

// ---------- webhook ----------

async fn webhook_test(State(app): State<AppState>) -> ApiResult {
    let held = app.status().held;
    let code = notify::send(&app, "test", "🔔 Colab Grabber 测试通知", held.as_ref())
        .await
        .map_err(bad)?;
    Ok(Json(json!({ "ok": true, "http_status": code })))
}
