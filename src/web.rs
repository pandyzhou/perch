use std::{collections::HashSet, convert::Infallible, sync::LazyLock, time::Duration};

use axum::{
    body::{Body, Bytes},
    extract::{ws::WebSocketUpgrade, DefaultBodyLimit, Path, Query, Request, State},
    http::{header, HeaderMap, Method, StatusCode, Uri},
    middleware::{self, Next},
    response::{
        sse::{Event, KeepAlive, Sse},
        Html, IntoResponse, Redirect, Response,
    },
    routing::{any, delete, get, patch, post, put},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tokio_stream::{wrappers::BroadcastStream, StreamExt};

use crate::{
    agent, auth, colab,
    config::{AuthMode, Config, ProbeConfig, WebhookConfig, GPU_MODELS, TPU_MODELS},
    exec, grabber, library, mcp, metrics, notify, oauth, plugins, probe,
    state::{Acct, AppState},
    usage,
};

const INDEX_HTML: &str = include_str!("../static/index.html");
const APP_JS: &str = include_str!("../static/app.js");
const LIBRARY_JS: &str = include_str!("../static/library.js");
const PLUGINS_JS: &str = include_str!("../static/plugins.js");
const STYLE_CSS: &str = include_str!("../static/style.css");
// the generated plugin pages (docs/page-generator.md)
const PAGEGEN_JS: &str = include_str!("../static/pagegen.js");
const COMPONENTS_JS: &str = include_str!("../static/components.js");
const RUNNERS_JS: &str = include_str!("../static/runners.js");
const BUILDBOX_JS: &str = include_str!("../static/buildbox.js");
// the chat page and the API tab (docs/chat-speech.md)
const CHAT_JS: &str = include_str!("../static/chat.js");
const MARKDOWN_JS: &str = include_str!("../static/markdown.js");
const APITAB_JS: &str = include_str!("../static/apitab.js");
const CHAT_CSS: &str = include_str!("../static/chat.css");
/// Fetched as text by buildbox.js and run in front of build.js inside the build box's Worker.
const BUILDBOX_PRELUDE_JS: &str = include_str!("../static/buildbox-prelude.js");
/// The build box's frame document (§3.7).
const BUILDBOX_HTML: &str = include_str!("../static/buildbox.html");
/// The plugin authoring guide (§9), a page of its own.
const GUIDE_HTML: &str = include_str!("../static/guide.html");
/// PhotoSwipe's core build as its npm package ships it (the version is in its first lines):
/// the image page's enlarged view zooms, pans and swipes the picture with it.
const PHOTOSWIPE_JS: &str = include_str!("../static/vendor/photoswipe.umd.min.js");
const PHOTOSWIPE_LICENSE: &str = include_str!("../static/vendor/photoswipe.LICENSE.txt");

/// Fingerprint of the page code. Open tabs compare it with their own copy and
/// reload when the container has been updated.
static ASSET_VERSION: LazyLock<String> = LazyLock::new(|| {
    let mut h = Sha256::new();
    h.update(env!("CARGO_PKG_VERSION"));
    h.update(INDEX_HTML);
    h.update(APP_JS);
    h.update(LIBRARY_JS);
    h.update(PLUGINS_JS);
    h.update(STYLE_CSS);
    h.update(PHOTOSWIPE_JS);
    h.update(PAGEGEN_JS);
    h.update(COMPONENTS_JS);
    h.update(RUNNERS_JS);
    h.update(CHAT_JS);
    h.update(MARKDOWN_JS);
    h.update(APITAB_JS);
    h.update(CHAT_CSS);
    h.update(BUILDBOX_JS);
    h.update(BUILDBOX_PRELUDE_JS);
    // the frame is asked for with ?v= too, and kept for good under that address
    h.update(BUILDBOX_HTML);
    h.finalize().iter().take(6).map(|b| format!("{b:02x}")).collect()
});
static INDEX_RENDERED: LazyLock<String> =
    LazyLock::new(|| INDEX_HTML.replace("__ASSET_VERSION__", &ASSET_VERSION));
/// Changes on every process start, so tabs know the log ids started over.
static BOOT_ID: LazyLock<String> = LazyLock::new(|| auth::random_token(12));

const NO_CACHE: (header::HeaderName, &str) = (header::CACHE_CONTROL, "no-cache");
/// For a file asked for with `?v=<ASSET_VERSION>`: a new version has a new address, so this one can be kept.
const VERSIONED: (header::HeaderName, &str) = (header::CACHE_CONTROL, "public, max-age=31536000, immutable");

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
        .route("/api/config", get(get_config).put(put_config))
        .route("/api/accounts/:id/task/start", post(task_start))
        .route("/api/accounts/:id/task/stop", post(task_stop))
        .route("/api/accounts/:id/held/release", post(held_release))
        .route("/api/accounts/:id/held/keepalive", post(held_keepalive))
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
        .route("/api/library", get(library_list))
        .route("/api/library/file", get(library_file))
        .route("/api/library/thumb", get(library_thumb))
        .route("/api/library/delete", post(library_delete))
        .route("/api/library/meta", put(library_meta))
        .route("/api/library/upload", post(library_upload).layer(DefaultBodyLimit::max(201 << 20)))
        .route("/api/library/pending", get(library_pending).post(library_decide))
        .merge(crate::chat::routes())
        .merge(crate::openai::admin_routes())
        .route_layer(middleware::from_fn_with_state(app.clone(), require_auth));

    // /v1 for outside programs: a bearer token, never the login cookie
    let openai_public = crate::openai::public_routes()
        .layer(DefaultBodyLimit::max(32 << 20))
        .layer(middleware::from_fn(crate::openai::cors));

    let agent_routes = Router::new()
        // machine agents on held machines: per-machine bearer token
        .route("/api/agent/ws", get(agent_ws))
        .route("/api/agent/status", post(agent_status_report))
        .route("/api/agent/package", get(agent_package))
        .route("/api/agent/files", get(agent_files))
        .route("/api/agent/file", get(agent_file_get).put(agent_file_put).delete(agent_file_delete))
        .route(
            "/api/agent/static",
            get(agent_static_get).put(agent_static_put).post(agent_static_activate),
        )
        // agents of the old layout: 410 Gone makes them stop ComfyUI and exit
        .route("/api/comfy/agent/*rest", any(gone))
        // the plugins' own pages, behind the panel login (checked in the handler)
        .route("/p/*rest", any(plugin_page))
        // files a page asks for by absolute path (tab-icon frames, icons)
        .route("/assets/*rest", get(plugin_root_asset))
        .route("/favicon.ico", get(plugin_root_asset))
        // addresses of the ComfyUI page from before plugins
        .route("/comfy/*rest", any(comfy_moved))
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024));

    Router::new()
        .route("/", get(|| async { ([NO_CACHE], Html(INDEX_RENDERED.as_str())) }))
        .route("/app.js", get(|uri: Uri| async move { asset(&uri, JS, APP_JS) }))
        .route("/library.js", get(|uri: Uri| async move { asset(&uri, JS, LIBRARY_JS) }))
        .route("/plugins.js", get(|uri: Uri| async move { asset(&uri, JS, PLUGINS_JS) }))
        .route("/pagegen.js", get(|uri: Uri| async move { asset(&uri, JS, PAGEGEN_JS) }))
        .route("/components.js", get(|uri: Uri| async move { asset(&uri, JS, COMPONENTS_JS) }))
        .route("/runners.js", get(|uri: Uri| async move { asset(&uri, JS, RUNNERS_JS) }))
        .route("/chat.js", get(|uri: Uri| async move { asset(&uri, JS, CHAT_JS) }))
        .route("/markdown.js", get(|uri: Uri| async move { asset(&uri, JS, MARKDOWN_JS) }))
        .route("/apitab.js", get(|uri: Uri| async move { asset(&uri, JS, APITAB_JS) }))
        .route("/chat.css", get(|uri: Uri| async move { asset(&uri, "text/css; charset=utf-8", CHAT_CSS) }))
        .route("/buildbox.js", get(|uri: Uri| async move { asset(&uri, JS, BUILDBOX_JS) }))
        .route("/buildbox-prelude.js", get(|uri: Uri| async move { asset(&uri, JS, BUILDBOX_PRELUDE_JS) }))
        .route("/buildbox.html", get(|uri: Uri| async move { buildbox_page(&uri) }))
        // the guide changes with the docs, not with the page code: always asked for again
        .route("/guide.html", get(|| async { ([NO_CACHE], Html(GUIDE_HTML)) }))
        .route("/style.css", get(|uri: Uri| async move { asset(&uri, "text/css; charset=utf-8", STYLE_CSS) }))
        .route("/vendor/photoswipe.umd.min.js", get(|uri: Uri| async move { asset(&uri, JS, PHOTOSWIPE_JS) }))
        .route(
            "/vendor/photoswipe.LICENSE.txt",
            get(|| async { ([(header::CONTENT_TYPE, "text/plain; charset=utf-8"), NO_CACHE], PHOTOSWIPE_LICENSE) }),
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
        .merge(agent_routes)
        .merge(openai_public)
        .merge(protected)
        .with_state(app)
}

const JS: &str = "application/javascript; charset=utf-8";

/// One of the page's files (its scripts, its style sheet, PhotoSwipe). Only the address the current
/// page asks for may be kept for good; any other (an older page's version, no version at all) is asked
/// for again each time.
fn asset(uri: &Uri, content_type: &'static str, body: &'static str) -> Response {
    ([(header::CONTENT_TYPE, content_type), page_cache(uri)], body).into_response()
}

/// Cache-Control of a page file: kept for good when asked for with the current version.
fn page_cache(uri: &Uri) -> (header::HeaderName, &'static str) {
    let current = uri.query().and_then(|q| q.strip_prefix("v=")) == Some(ASSET_VERSION.as_str());
    if current {
        VERSIONED
    } else {
        NO_CACHE
    }
}

/// The build box's policy (docs/page-generator.md §3.7.2, confirmed by the spike in headless
/// Edge): its own sandbox and opaque origin, scripts only inline or from blob: Workers, no
/// network of any kind. It is the only thing that stops a dynamic import() in plugin code, so
/// it is always sent and never loosened: no 'unsafe-eval', no allow-same-origin, no sources.
/// The unit test below holds it to this text; the mock's copy must be the same string.
const BUILDBOX_CSP: &str = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; child-src blob:; connect-src 'none'; img-src 'none'; style-src 'none'; font-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

/// The frame document of the build box, where plugin scripts run (in a Worker it starts). No
/// login (it holds no data); its own headers, so it never inherits the panel's policy.
fn buildbox_page(uri: &Uri) -> Response {
    (
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CONTENT_SECURITY_POLICY, BUILDBOX_CSP),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            page_cache(uri),
        ],
        BUILDBOX_HTML,
    )
        .into_response()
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

/// Which of the account's machines a request is about; may be left out when it holds one.
#[derive(Deserialize, Default)]
struct MachineQuery {
    #[serde(default)]
    session: Option<String>,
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

fn cli_json(out: &colab::CliOutput) -> Value {
    json!({ "ok": out.ok(), "output": out.combined(), "summary": out.summary() })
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
    Ok(Json(json!({ "auth_mode": acct.auth_mode(), "adc": adc_info })))
}

fn set_auth_mode(acct: &Acct, mode: AuthMode) -> Result<(), ApiError> {
    acct.set_auth_mode(mode).map_err(internal)?;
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
    if acct.auth_mode() == AuthMode::Adc {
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
        if acct.auth_mode() != AuthMode::Oauth2 {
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

// ---------- 素材库 (library) ----------

#[derive(Deserialize)]
struct LibraryQuery {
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
        .map_err(bad)?;
    library::push(&app, "generated", Some(&plugin), None);
    Ok(Json(json!(done)))
}

// ---------- the plugins' own pages ----------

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

/// The ComfyUI page from before plugins: a machine's page is now the MOSS-Image plugin's.
async fn comfy_moved(uri: Uri) -> Response {
    let rest = uri.path().strip_prefix("/comfy/").unwrap_or("");
    let mut parts = rest.splitn(3, '/');
    let (id, session) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    if crate::config::valid_account_id(id) && colab::valid_session_name(session) {
        let mut to = format!("/p/{id}/{session}/{}/{}", crate::config::LEGACY_PLUGIN, parts.next().unwrap_or(""));
        if let Some(q) = uri.query() {
            to.push('?');
            to.push_str(q);
        }
        return Redirect::permanent(&to).into_response();
    }
    Redirect::to("/#plugins").into_response()
}

// ---------- machine agents ----------

fn agent_rejected() -> Response {
    ApiError(StatusCode::UNAUTHORIZED, "令牌无效".into()).into_response()
}

/// Every endpoint of the agents of the old layout: they stop ComfyUI and exit.
async fn gone() -> Response {
    (
        StatusCode::GONE,
        Json(json!({ "error": "面板已改用插件：请在「插件」页重新部署", "stop": true })),
    )
        .into_response()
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

#[cfg(test)]
mod tests {
    use super::*;

    fn header_of(resp: &Response, name: header::HeaderName) -> String {
        resp.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string()
    }

    /// Loosening the build box's policy needs a change here too, on purpose.
    #[test]
    fn the_buildbox_policy_is_not_loosened() {
        assert_eq!(
            BUILDBOX_CSP,
            "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; \
             child-src blob:; connect-src 'none'; img-src 'none'; style-src 'none'; font-src 'none'; \
             media-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; \
             frame-ancestors 'self'"
        );
        for never in ["unsafe-eval", "allow-same-origin", "allow-top-navigation", "allow-popups", "allow-forms", "http", "*"] {
            assert!(!BUILDBOX_CSP.contains(never), "{never}");
        }
    }

    #[test]
    fn the_buildbox_frame_is_sent_with_its_policy() {
        let current = format!("/buildbox.html?v={}", ASSET_VERSION.as_str());
        for (uri, cache) in [("/buildbox.html", NO_CACHE.1), ("/buildbox.html?v=old", NO_CACHE.1), (current.as_str(), VERSIONED.1)] {
            let resp = buildbox_page(&uri.parse::<Uri>().unwrap());
            assert_eq!(header_of(&resp, header::CONTENT_SECURITY_POLICY), BUILDBOX_CSP);
            assert_eq!(header_of(&resp, header::REFERRER_POLICY), "no-referrer");
            assert_eq!(header_of(&resp, header::X_CONTENT_TYPE_OPTIONS), "nosniff");
            assert_eq!(header_of(&resp, header::CONTENT_TYPE), "text/html; charset=utf-8");
            assert_eq!(header_of(&resp, header::CACHE_CONTROL), cache, "{uri}");
        }
    }

    #[test]
    fn page_scripts_are_kept_only_for_the_current_version() {
        let current = format!("/buildbox-prelude.js?v={}", ASSET_VERSION.as_str());
        let resp = asset(&current.parse::<Uri>().unwrap(), JS, BUILDBOX_PRELUDE_JS);
        assert_eq!(header_of(&resp, header::CACHE_CONTROL), VERSIONED.1);
        let resp = asset(&"/buildbox-prelude.js".parse::<Uri>().unwrap(), JS, BUILDBOX_PRELUDE_JS);
        assert_eq!(header_of(&resp, header::CACHE_CONTROL), NO_CACHE.1);
    }
}
