//! The public model API (docs/architecture.md): tokens, usage counting, `/v1/models`, and the three
//! request shapes llama-server speaks itself: OpenAI Chat Completions (`/v1/chat/completions`),
//! Anthropic Messages (`/v1/messages`) and OpenAI Responses (`/v1/responses`). Also the token
//! routes of the 「API」 tab.

use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    convert::Infallible,
    future::Future,
    pin::Pin,
    sync::{
        atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering},
        Mutex,
    },
    time::Duration,
};

use axum::{
    body::{Body, Bytes},
    extract::{Path, Query, Request, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    routing::{any, get, patch, post},
    Json, Router,
};
use chrono::{FixedOffset, TimeZone, Utc};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;

use crate::{
    agent::{self, ServiceError},
    auth,
    config::ApiToken,
    inference::{self, SseParser},
    plugins,
    state::{now_ms, AppState},
};

// ---------- limits ----------

/// Requests in flight per token.
const MAX_INFLIGHT_PER_TOKEN: usize = 4;
/// Requests in flight over all tokens.
const MAX_INFLIGHT_TOTAL: usize = 16;
/// Requests per token in the sliding window.
const MAX_PER_WINDOW: usize = 120;
const WINDOW_MS: i64 = 60_000;
/// Messages in one request.
const MAX_MESSAGES: usize = 2000;
/// Request body (base64 pictures).
const MAX_BODY_BYTES: usize = 32 << 20;
/// A non-streamed answer.
const MAX_ANSWER_BYTES: usize = 64 << 20;
/// An upstream error body.
const MAX_ERROR_BYTES: usize = 1 << 20;
/// Tokens that may exist, revoked ones included.
const MAX_TOKENS: usize = 50;
const MAX_NAME_CHARS: usize = 40;

/// The model gets this long to start answering.
const HEAD_TIMEOUT: Duration = Duration::from_secs(600);
/// After this long without a head the panel commits 200.
const COMMIT_AFTER: Duration = Duration::from_secs(20);
/// Heartbeat while nothing arrives.
const KEEPALIVE: Duration = Duration::from_secs(15);
/// The caps of every candidate are fetched at most this long.
const CAPS_TIMEOUT: Duration = Duration::from_secs(5);

const USAGE_FILE: &str = "openai-usage.json";
const FLUSH_EVERY_MS: i64 = 30_000;
const EVENT_EVERY_MS: i64 = 5_000;
const KEEP_DAYS: i64 = 90;

// ---------- state ----------

/// The API's own state (tokens as loaded, usage counters, limiter).
#[derive(Default)]
pub struct ApiState {
    /// A copy of `config.openai.tokens`, so a request does not touch the config.
    tokens: Mutex<Vec<ApiToken>>,
    usage: Mutex<UsageFile>,
    dirty: AtomicBool,
    event_pending: AtomicBool,
    last_flush: AtomicI64,
    last_event: AtomicI64,
    /// token id -> request times (ms) inside the window.
    hits: Mutex<HashMap<String, VecDeque<i64>>>,
    gate: Mutex<Gate>,
    /// Turns among instances with the same load.
    rr: AtomicUsize,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
struct Counts {
    requests: u64,
    errors: u64,
    prompt_tokens: u64,
    completion_tokens: u64,
}

impl Counts {
    fn add(&mut self, o: &Counts) {
        self.requests += o.requests;
        self.errors += o.errors;
        self.prompt_tokens += o.prompt_tokens;
        self.completion_tokens += o.completion_tokens;
    }
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(default)]
struct TokenUsage {
    #[serde(flatten)]
    total: Counts,
    last_used: i64,
    days: BTreeMap<String, Counts>,
}

#[derive(Serialize, Deserialize, Default, Debug)]
#[serde(default)]
struct UsageFile {
    v: u32,
    tokens: HashMap<String, TokenUsage>,
}

/// Startup: read the tokens and the usage, start the flush task.
pub fn load(app: &AppState) {
    *app.openai.tokens.lock().unwrap() = app.openai_config().tokens;
    let path = app.data_dir.join(USAGE_FILE);
    if let Ok(text) = std::fs::read_to_string(&path) {
        match serde_json::from_str::<UsageFile>(&text) {
            Ok(u) => *app.openai.usage.lock().unwrap() = u,
            Err(e) => app.log("warn", format!("API 用量文件读不了，从零开始：{e}")),
        }
    }
    let app = app.clone();
    tokio::spawn(async move {
        let mut t = tokio::time::interval(Duration::from_secs(1));
        loop {
            t.tick().await;
            tick(&app);
        }
    });
}

/// Once a second: write the usage (at most every 30 s), tell pages (at most every 5 s).
fn tick(app: &AppState) {
    let st = &app.openai;
    let now = now_ms();
    if st.dirty.load(Ordering::Relaxed) && now - st.last_flush.load(Ordering::Relaxed) >= FLUSH_EVERY_MS {
        flush_usage(app);
    }
    if st.event_pending.load(Ordering::Relaxed) && now - st.last_event.load(Ordering::Relaxed) >= EVENT_EVERY_MS {
        st.event_pending.store(false, Ordering::Relaxed);
        st.last_event.store(now, Ordering::Relaxed);
        push_event(app);
    }
}

fn push_event(app: &AppState) {
    let _ = app.events.send(("openai".into(), "{}".into()));
}

/// Write `data/openai-usage.json` now.
fn flush_usage(app: &AppState) {
    let st = &app.openai;
    st.dirty.store(false, Ordering::Relaxed);
    st.last_flush.store(now_ms(), Ordering::Relaxed);
    let text = {
        let mut u = st.usage.lock().unwrap();
        u.v = 1;
        serde_json::to_string(&*u)
    };
    let ok = match text {
        Ok(text) => {
            let path = app.data_dir.join(USAGE_FILE);
            let tmp = app.data_dir.join(format!("{USAGE_FILE}.tmp"));
            std::fs::write(&tmp, text).is_ok() && std::fs::rename(&tmp, &path).is_ok()
        }
        Err(_) => false,
    };
    if !ok {
        st.dirty.store(true, Ordering::Relaxed);
    }
}

// ---------- days ----------

/// The panel's time zone: TZ_OFFSET_HOURS, default +8. The usage days, the names of new sessions and the
/// tab titles of the plugins' own pages are in it.
pub fn tz_offset() -> FixedOffset {
    let hours: i32 = std::env::var("TZ_OFFSET_HOURS")
        .ok()
        .and_then(|s| s.trim().parse().ok())
        .filter(|h: &i32| (-12..=14).contains(h))
        .unwrap_or(8);
    FixedOffset::east_opt(hours * 3600).unwrap_or_else(|| FixedOffset::east_opt(0).unwrap())
}

/// `2026-12-13`, `ago` days before the day of `ms`.
fn day_key(ms: i64, off: FixedOffset, ago: i64) -> String {
    let t = Utc.timestamp_millis_opt(ms).single().unwrap_or_else(Utc::now).with_timezone(&off);
    (t - chrono::Duration::days(ago)).format("%Y-%m-%d").to_string()
}

/// Count something for a token, now.
fn bump(app: &AppState, token: &str, delta: &Counts, touch: bool) {
    // a deleted token's usage is not brought back by a request that was still running
    if !app.openai.tokens.lock().unwrap().iter().any(|t| t.id == token) {
        return;
    }
    let now = now_ms();
    let off = tz_offset();
    let day = day_key(now, off, 0);
    let cutoff = day_key(now, off, KEEP_DAYS);
    {
        let mut u = app.openai.usage.lock().unwrap();
        let e = u.tokens.entry(token.to_string()).or_default();
        e.total.add(delta);
        if touch {
            e.last_used = now;
        }
        let fresh = !e.days.contains_key(&day);
        e.days.entry(day).or_default().add(delta);
        if fresh {
            e.days.retain(|k, _| k.as_str() >= cutoff.as_str());
        }
    }
    app.openai.dirty.store(true, Ordering::Relaxed);
    app.openai.event_pending.store(true, Ordering::Relaxed);
}

/// Counts one request, and its result when dropped (the stream may be cut at any time).
struct Recorder {
    app: AppState,
    token: String,
    /// False: counts nothing (a token-counting call is no answer).
    on: bool,
    error: bool,
    /// (prompt, completion) from the service's `usage`.
    usage: Option<(u64, u64)>,
    /// Chunks with content, the fallback for a cut stream.
    chunks: u64,
}

impl Recorder {
    fn new(app: &AppState, token: &str) -> Recorder {
        bump(app, token, &Counts { requests: 1, ..Counts::default() }, true);
        Recorder { app: app.clone(), token: token.to_string(), on: true, error: false, usage: None, chunks: 0 }
    }

    /// One that counts nothing.
    fn silent(app: &AppState, token: &str) -> Recorder {
        Recorder { app: app.clone(), token: token.to_string(), on: false, error: false, usage: None, chunks: 0 }
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        if !self.on {
            return;
        }
        let (p, c) = self.usage.unwrap_or((0, self.chunks));
        let d = Counts { requests: 0, errors: u64::from(self.error), prompt_tokens: p, completion_tokens: c };
        if d != Counts::default() {
            bump(&self.app, &self.token, &d, false);
        }
    }
}

// ---------- limits ----------

#[derive(Default)]
struct Gate {
    per: HashMap<String, usize>,
    total: usize,
}

#[derive(Debug, PartialEq)]
enum GateDeny {
    Token,
    Total,
}

fn gate_enter(g: &mut Gate, token: &str, max_token: usize, max_total: usize) -> Result<(), GateDeny> {
    if g.per.get(token).copied().unwrap_or(0) >= max_token {
        return Err(GateDeny::Token);
    }
    if g.total >= max_total {
        return Err(GateDeny::Total);
    }
    *g.per.entry(token.to_string()).or_insert(0) += 1;
    g.total += 1;
    Ok(())
}

fn gate_leave(g: &mut Gate, token: &str) {
    if let Some(n) = g.per.get_mut(token) {
        *n = n.saturating_sub(1);
        if *n == 0 {
            g.per.remove(token);
        }
    }
    g.total = g.total.saturating_sub(1);
}

/// A place among the requests in flight; given back on drop.
struct Slot {
    app: AppState,
    token: String,
}

impl Drop for Slot {
    fn drop(&mut self) {
        gate_leave(&mut self.app.openai.gate.lock().unwrap(), &self.token);
    }
}

/// Sliding window: allow one more hit at `now`, or say in how many seconds one frees up.
fn window_check(hits: &mut VecDeque<i64>, now: i64, max: usize, window_ms: i64) -> Result<(), u64> {
    while let Some(&first) = hits.front() {
        if now - first >= window_ms {
            hits.pop_front();
        } else {
            break;
        }
    }
    if hits.len() >= max {
        let wait = hits.front().map(|f| f + window_ms - now).unwrap_or(1000);
        return Err(((wait + 999) / 1000).max(1) as u64);
    }
    hits.push_back(now);
    Ok(())
}

fn take_slot(app: &AppState, token: &str) -> Result<Slot, ApiErr> {
    let now = now_ms();
    {
        let mut h = app.openai.hits.lock().unwrap();
        let q = h.entry(token.to_string()).or_default();
        window_check(q, now, MAX_PER_WINDOW, WINDOW_MS).map_err(rate_limited)?;
    }
    {
        let mut g = app.openai.gate.lock().unwrap();
        gate_enter(&mut g, token, MAX_INFLIGHT_PER_TOKEN, MAX_INFLIGHT_TOTAL).map_err(|d| match d {
            GateDeny::Token => too_many_inflight(),
            GateDeny::Total => server_busy(),
        })?;
    }
    Ok(Slot { app: app.clone(), token: token.to_string() })
}

// ---------- the request shapes ----------

/// The request shapes `/v1` speaks. llama-server speaks all three itself, so a request goes on as
/// it is; the panel reads the answers for the usage and writes its own errors in the shape.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Api {
    /// OpenAI Chat Completions (`/v1/chat/completions`).
    Chat,
    /// Anthropic Messages (`/v1/messages`): Claude Code, Anthropic's SDKs.
    Messages,
    /// OpenAI Responses (`/v1/responses`): Codex, OpenAI's newer SDK calls.
    Responses,
}

impl Api {
    /// The service's path after the plugin's API path (`/v1`); `count`: the token-counting call.
    fn path(self, count: bool) -> &'static str {
        match (self, count) {
            (Api::Chat, _) => "/chat/completions",
            (Api::Messages, false) => "/messages",
            (Api::Messages, true) => "/messages/count_tokens",
            (Api::Responses, false) => "/responses",
            (Api::Responses, true) => "/responses/input_tokens",
        }
    }

    /// The list a request carries.
    fn list_key(self) -> &'static str {
        if self == Api::Responses {
            "input"
        } else {
            "messages"
        }
    }

    /// The 400 for a body without it.
    fn body_hint(self) -> &'static str {
        if self == Api::Responses {
            "请求体要是 JSON 对象，并带上 input（文字或列表）"
        } else {
            "请求体要是 JSON 对象，并带上 messages 列表"
        }
    }
}

/// A request without a body tells its shape by its headers: Anthropic's clients send `anthropic-version`.
fn shape_of(headers: &HeaderMap) -> Api {
    if headers.contains_key("anthropic-version") {
        Api::Messages
    } else {
        Api::Chat
    }
}

// ---------- errors ----------

struct ApiErr {
    status: StatusCode,
    body: Value,
    retry_after: Option<u64>,
}

fn err_body(typ: &str, code: &str, message: &str) -> Value {
    json!({ "error": { "message": message, "type": typ, "param": null, "code": code } })
}

impl ApiErr {
    fn new(status: u16, typ: &str, code: &str, message: impl AsRef<str>) -> ApiErr {
        ApiErr {
            status: StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            body: err_body(typ, code, message.as_ref()),
            retry_after: None,
        }
    }

    /// What the service answered with a 4xx/5xx head: its own error JSON as it is, else wrapped.
    fn from_upstream(status: u16, body: &[u8]) -> ApiErr {
        let st = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
        if let Ok(v) = serde_json::from_slice::<Value>(body) {
            if v.get("error").is_some_and(Value::is_object) {
                return ApiErr { status: st, body: v, retry_after: None };
            }
            if let Some(Value::String(s)) = v.get("error") {
                let typ = if status >= 500 { "server_error" } else { "invalid_request_error" };
                return ApiErr { status: st, body: err_body(typ, "upstream_error", s), retry_after: None };
            }
        }
        let text: String = String::from_utf8_lossy(body).trim().chars().take(500).collect();
        let detail = if text.is_empty() { format!("状态 {status}") } else { text };
        let typ = if status >= 500 { "server_error" } else { "invalid_request_error" };
        ApiErr {
            status: st,
            body: err_body(typ, "upstream_error", &format!("机器上的模型服务出错了：{detail}")),
            retry_after: None,
        }
    }
}

impl ApiErr {
    /// The body in `api`'s shape: Anthropic's for Messages, OpenAI's for the others.
    fn body_for(&self, api: Api) -> Value {
        match api {
            Api::Messages => anthropic_error(&self.body, self.status.as_u16()),
            Api::Chat | Api::Responses => self.body.clone(),
        }
    }

    fn respond(self, api: Api) -> Response {
        let mut r = (self.status, Json(self.body_for(api))).into_response();
        if let Some(s) = self.retry_after {
            if let Ok(v) = HeaderValue::from_str(&s.to_string()) {
                r.headers_mut().insert(header::RETRY_AFTER, v);
            }
        }
        r
    }
}

/// Anthropic's error type for a status.
fn anthropic_type(status: u16) -> &'static str {
    match status {
        401 => "authentication_error",
        403 => "permission_error",
        404 => "not_found_error",
        413 => "request_too_large",
        429 => "rate_limit_error",
        504 => "timeout_error",
        529 => "overloaded_error",
        s if s < 500 => "invalid_request_error",
        _ => "api_error",
    }
}

/// An error in Anthropic's shape, `{"type":"error","error":{"type","message"}}`, from an
/// OpenAI-shaped body (the panel's and llama-server's) or from llama-server's bare error object.
fn anthropic_error(body: &Value, status: u16) -> Value {
    if body.get("type").and_then(Value::as_str) == Some("error") && body.get("error").is_some_and(Value::is_object) {
        return body.clone();
    }
    let e = body.get("error").filter(|e| e.is_object()).unwrap_or(body);
    let message = e.get("message").and_then(Value::as_str).unwrap_or("机器上的模型服务出错了");
    json!({ "type": "error", "error": { "type": anthropic_type(status), "message": message } })
}

fn unauthorized(missing: bool) -> ApiErr {
    let msg = if missing {
        "请求要带上令牌：Authorization: Bearer <令牌>，或者 x-api-key: <令牌>"
    } else {
        "API 令牌无效或已吊销"
    };
    ApiErr::new(401, "invalid_request_error", "invalid_api_key", msg)
}

fn bad_request(msg: &str) -> ApiErr {
    ApiErr::new(400, "invalid_request_error", "invalid_request", msg)
}

fn body_too_large() -> ApiErr {
    ApiErr::new(413, "invalid_request_error", "request_too_large", "请求体太大了（最多 32 MB）")
}

fn model_not_found(requested: &str, available: &[String]) -> ApiErr {
    let tail = if available.is_empty() { "现在没有可用的模型".to_string() } else { format!("现在可用：{}", available.join("、")) };
    ApiErr::new(404, "invalid_request_error", "model_not_found", format!("没有模型「{requested}」。{tail}"))
}

fn no_model() -> ApiErr {
    ApiErr::new(503, "server_error", "no_model_running", "现在没有机器在运行对话模型：先在面板「创作 › 插件」里部署")
}

fn rate_limited(retry: u64) -> ApiErr {
    let mut e = ApiErr::new(
        429,
        "rate_limit_error",
        "rate_limit_exceeded",
        format!("请求太频繁了（每分钟最多 {MAX_PER_WINDOW} 次）"),
    );
    e.retry_after = Some(retry);
    e
}

fn too_many_inflight() -> ApiErr {
    let mut e = ApiErr::new(
        429,
        "rate_limit_error",
        "rate_limit_exceeded",
        format!("这个令牌同时进行的请求太多了（最多 {MAX_INFLIGHT_PER_TOKEN} 个）"),
    );
    e.retry_after = Some(1);
    e
}

fn server_busy() -> ApiErr {
    let mut e = ApiErr::new(429, "rate_limit_error", "server_busy", "面板同时处理的接口请求太多了，稍后再试");
    e.retry_after = Some(2);
    e
}

fn upstream_error(detail: &str) -> ApiErr {
    ApiErr::new(502, "server_error", "upstream_error", format!("机器上的模型服务出错了：{detail}"))
}

fn upstream_timeout() -> ApiErr {
    ApiErr::new(504, "server_error", "upstream_timeout", format!("模型 {} 秒内没有开始回答", HEAD_TIMEOUT.as_secs()))
}

// ---------- tokens ----------

/// A new secret with its hash and prefix.
fn new_token() -> (String, String, String) {
    let secret = format!("cgk-{}", auth::random_token(40));
    let hash = auth::sha256_hex(secret.as_bytes());
    let prefix: String = secret.chars().take(12).collect();
    (secret, hash, prefix)
}

/// The live token whose hash matches the secret. Every hash is compared, in constant time.
fn find_token<'a>(tokens: &'a [ApiToken], secret: &str) -> Option<&'a ApiToken> {
    let h = auth::sha256_hex(secret.as_bytes());
    let mut found = None;
    for t in tokens {
        if auth::ct_eq(t.hash.as_bytes(), h.as_bytes()) && t.revoked_at.is_none() {
            found = Some(t);
        }
    }
    found
}

/// The token a request carries: `Authorization: Bearer …` (OpenAI's clients, Claude Code's
/// `ANTHROPIC_AUTH_TOKEN`) or `x-api-key` (Anthropic's SDKs, Claude Code's `ANTHROPIC_API_KEY`).
fn secret_of(headers: &HeaderMap) -> Option<String> {
    let bearer = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split_once(' '))
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
        .map(|(_, rest)| rest.trim())
        .filter(|rest| !rest.is_empty());
    let key = || headers.get("x-api-key").and_then(|v| v.to_str().ok()).map(str::trim).filter(|k| !k.is_empty());
    bearer.or_else(key).map(str::to_string)
}

fn authenticate(app: &AppState, headers: &HeaderMap) -> Result<ApiToken, ApiErr> {
    let Some(secret) = secret_of(headers) else { return Err(unauthorized(true)) };
    let tokens = app.openai.tokens.lock().unwrap();
    find_token(&tokens, &secret).cloned().ok_or_else(|| unauthorized(false))
}

// ---------- models ----------

/// A ready deployment that may answer, with its model id.
struct Cand {
    account: String,
    session: String,
    label: String,
    plugin: String,
    ready_at: i64,
    model: String,
    api_path: String,
    n_ctx: Option<u64>,
    vision: Option<bool>,
}

/// The ready deployments of enabled plugins that offer an OpenAI chat API, each with its model id
/// (and, with `with_caps`, its context size and vision).
async fn list_candidates(app: &AppState, with_caps: bool) -> Vec<Cand> {
    let mut picked = Vec::new();
    for inst in agent::ready_instances(app, None) {
        if !app.plugin_config(&inst.plugin).enabled {
            continue;
        }
        let Some(pl) = plugins::get(app, &inst.plugin) else { continue };
        let Some(api) = plugins::api_of(&pl) else { continue };
        if api.kind != "openai-chat" || !api.expose() {
            continue;
        }
        let path = api.path().to_string();
        picked.push((inst, path));
    }
    let looked = futures_util::future::join_all(picked.iter().map(|(inst, _)| async move {
        tokio::time::timeout(CAPS_TIMEOUT, async move {
            let model = inference::model_id(app, inst).await;
            let caps = if with_caps { Some(inference::caps(app, inst).await) } else { None };
            (model, caps)
        })
        .await
        .ok()
    }))
    .await;
    picked
        .into_iter()
        .zip(looked)
        .map(|((inst, api_path), got)| {
            let (model, n_ctx, vision) = match got {
                Some((m, c)) => (m, c.as_ref().and_then(|c| c.n_ctx), c.as_ref().and_then(|c| c.vision)),
                None => (String::new(), None, None),
            };
            let model = if model.is_empty() { inst.plugin.clone() } else { model };
            Cand {
                account: inst.account,
                session: inst.session,
                label: inst.label,
                plugin: inst.plugin,
                ready_at: inst.ready_at,
                model,
                api_path,
                n_ctx,
                vision,
            }
        })
        .collect()
}

/// Which candidates a request's `model` means: a model id; else a plugin id; else, when only one
/// model runs, that one. `pairs` are (model id, plugin id). Empty: 404.
fn resolve(requested: &str, pairs: &[(&str, &str)]) -> Vec<usize> {
    let by_id: Vec<usize> = (0..pairs.len()).filter(|&i| pairs[i].0 == requested).collect();
    if !by_id.is_empty() {
        return by_id;
    }
    let by_plugin: Vec<usize> = (0..pairs.len()).filter(|&i| pairs[i].1 == requested).collect();
    if !by_plugin.is_empty() {
        return by_plugin;
    }
    let mut ids: Vec<&str> = pairs.iter().map(|p| p.0).collect();
    ids.sort_unstable();
    ids.dedup();
    if ids.len() == 1 {
        return (0..pairs.len()).collect();
    }
    Vec::new()
}

/// The candidate to use: the fewest open requests; among equals, turns by `rr`.
fn pick(loads: &[usize], rr: usize) -> Option<usize> {
    let min = *loads.iter().min()?;
    let tied: Vec<usize> = (0..loads.len()).filter(|&i| loads[i] == min).collect();
    Some(tied[rr % tied.len()])
}

struct ModelGroup {
    id: String,
    plugin: String,
    /// Seconds.
    created: i64,
    n_ctx: Option<u64>,
    vision: Option<bool>,
    members: Vec<usize>,
}

/// One entry per model id, by id.
fn group_models(cands: &[Cand]) -> Vec<ModelGroup> {
    let mut map: BTreeMap<&str, ModelGroup> = BTreeMap::new();
    for (i, c) in cands.iter().enumerate() {
        let g = map.entry(c.model.as_str()).or_insert_with(|| ModelGroup {
            id: c.model.clone(),
            plugin: c.plugin.clone(),
            created: c.ready_at / 1000,
            n_ctx: None,
            vision: None,
            members: Vec::new(),
        });
        g.created = g.created.min(c.ready_at / 1000);
        g.n_ctx = g.n_ctx.or(c.n_ctx);
        g.vision = g.vision.or(c.vision);
        g.members.push(i);
    }
    map.into_values().collect()
}

/// One model, in OpenAI's words and Anthropic's (`type`, `display_name`, `created_at`).
fn model_json(g: &ModelGroup) -> Value {
    let created_at =
        Utc.timestamp_opt(g.created, 0).single().map(|t| t.to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    json!({
        "id": g.id, "object": "model", "created": g.created, "owned_by": "colab-grabber",
        "type": "model", "display_name": g.id, "created_at": created_at,
        "meta": { "plugin": g.plugin, "instances": g.members.len(), "n_ctx": g.n_ctx, "vision": g.vision }
    })
}

async fn models_list(State(app): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = authenticate(&app, &headers) {
        return e.respond(shape_of(&headers));
    }
    let cands = list_candidates(&app, true).await;
    let data: Vec<Value> = group_models(&cands).iter().map(model_json).collect();
    // OpenAI's list, with Anthropic's paging fields
    let first = data.first().map_or(Value::Null, |m| m["id"].clone());
    let last = data.last().map_or(Value::Null, |m| m["id"].clone());
    Json(json!({ "object": "list", "data": data, "has_more": false, "first_id": first, "last_id": last }))
        .into_response()
}

async fn models_one(State(app): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> Response {
    if let Err(e) = authenticate(&app, &headers) {
        return e.respond(shape_of(&headers));
    }
    let cands = list_candidates(&app, true).await;
    let groups = group_models(&cands);
    match groups.iter().find(|g| g.id == id) {
        Some(g) => Json(model_json(g)).into_response(),
        None => {
            let ids: Vec<String> = groups.iter().map(|g| g.id.clone()).collect();
            model_not_found(&id, &ids).respond(shape_of(&headers))
        }
    }
}

async fn unsupported(headers: HeaderMap) -> Response {
    ApiErr::new(
        404,
        "invalid_request_error",
        "unsupported_endpoint",
        "这个接口只提供对话：/v1/chat/completions、/v1/messages、/v1/responses 和 /v1/models",
    )
    .respond(shape_of(&headers))
}

// ---------- the request body ----------

/// Look at the request: (stream, client asked for usage). Adds `stream_options.include_usage`
/// when a stream did not ask for it; the third value says the body changed.
fn prepare_body(v: &mut Value) -> (bool, bool, bool) {
    let stream = v.get("stream").and_then(Value::as_bool).unwrap_or(false);
    let client_usage = v
        .get("stream_options")
        .and_then(|s| s.get("include_usage"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if !stream || client_usage {
        return (stream, client_usage, false);
    }
    let Some(obj) = v.as_object_mut() else { return (stream, client_usage, false) };
    let so = obj.entry("stream_options").or_insert_with(|| json!({}));
    if !so.is_object() {
        *so = json!({});
    }
    so["include_usage"] = Value::Bool(true);
    (stream, client_usage, true)
}

/// Check the parsed request: an object with its list (`messages`; Responses: `input`, which may
/// also be a text) of at most 2000.
fn check_request(v: &Value, api: Api) -> Result<(), ApiErr> {
    let key = api.list_key();
    match v.get(key) {
        Some(Value::Array(m)) if m.len() > MAX_MESSAGES => Err(bad_request(&format!("{key} 最多 {MAX_MESSAGES} 条"))),
        Some(Value::Array(_)) => Ok(()),
        Some(Value::String(_)) if api == Api::Responses => Ok(()),
        _ => Err(bad_request(api.body_hint())),
    }
}

// ---------- reading the service's answer ----------

/// What a stream showed so far.
#[derive(Default, Debug)]
struct StreamAcc {
    /// Prompt and completion tokens, as the service reported them.
    prompt: Option<u64>,
    completion: Option<u64>,
    /// Chunks with content or reasoning.
    chunks: u64,
    error: bool,
}

impl StreamAcc {
    /// (prompt, completion) once the service reported either; a missing completion is the chunks.
    fn usage(&self) -> Option<(u64, u64)> {
        if self.prompt.is_none() && self.completion.is_none() {
            return None;
        }
        Some((self.prompt.unwrap_or(0), self.completion.unwrap_or(self.chunks)))
    }
}

/// (prompt, completion) of an answer's or chunk's `usage`, in `api`'s words.
fn usage_of(v: &Value, api: Api) -> Option<(u64, u64)> {
    let u = v.get("usage")?;
    let n = |k: &str| u.get(k).and_then(Value::as_u64);
    match api {
        Api::Chat => Some((n("prompt_tokens")?, n("completion_tokens").unwrap_or(0))),
        Api::Messages => Some((anthropic_prompt(u)?, n("output_tokens").unwrap_or(0))),
        Api::Responses => Some((n("input_tokens")?, n("output_tokens").unwrap_or(0))),
    }
}

/// Anthropic counts the cached part of the prompt apart: the whole prompt.
fn anthropic_prompt(u: &Value) -> Option<u64> {
    let n = |k: &str| u.get(k).and_then(Value::as_u64);
    Some(n("input_tokens")? + n("cache_read_input_tokens").unwrap_or(0) + n("cache_creation_input_tokens").unwrap_or(0))
}

fn sse_data(s: &str) -> String {
    let mut out = String::new();
    for l in s.lines() {
        out.push_str("data: ");
        out.push_str(l);
        out.push('\n');
    }
    if out.is_empty() {
        out.push_str("data: \n");
    }
    out.push('\n');
    out
}

/// One upstream event: the text to send on (None: dropped), counting as it goes.
fn handle_event(data: &str, model: &str, client_usage: bool, acc: &mut StreamAcc) -> Option<String> {
    if data.trim() == "[DONE]" {
        return Some("data: [DONE]\n\n".to_string());
    }
    let Ok(mut v) = serde_json::from_str::<Value>(data) else { return Some(sse_data(data)) };
    if v.get("error").is_some() {
        acc.error = true;
        return Some(sse_data(data));
    }
    if let Some((p, c)) = usage_of(&v, Api::Chat) {
        acc.prompt = Some(p);
        acc.completion = Some(c);
    }
    let choices = v.get("choices").and_then(Value::as_array);
    let usage_only = choices.map(|c| c.is_empty()).unwrap_or(true) && v.get("usage").is_some_and(|u| !u.is_null());
    if usage_only && !client_usage {
        return None;
    }
    if let Some(d) = choices.and_then(|c| c.first()).and_then(|c| c.get("delta")) {
        let has = |k: &str| d.get(k).and_then(Value::as_str).is_some_and(|s| !s.is_empty());
        if has("content") || has("reasoning_content") {
            acc.chunks += 1;
        }
    }
    if let Some(o) = v.as_object_mut() {
        o.insert("model".into(), Value::String(model.to_string()));
    }
    Some(sse_data(&v.to_string()))
}

/// One upstream event of a Messages or Responses stream: the text to send on, under its event
/// name, counting as it goes; the model is named as in the list. On Messages an error of the
/// service becomes Anthropic's shape.
fn handle_named(api: Api, event: &str, data: &str, model: &str, acc: &mut StreamAcc) -> String {
    let named = |d: &str| {
        if event.is_empty() {
            sse_data(d)
        } else {
            format!("event: {event}\n{}", sse_data(d))
        }
    };
    let Ok(mut v) = serde_json::from_str::<Value>(data) else { return named(data) };
    let typ = v.get("type").and_then(Value::as_str).unwrap_or_default().to_string();
    if event == "error" || typ == "error" || typ == "response.failed" || v.get("error").is_some_and(|e| !e.is_null()) {
        acc.error = true;
        if api == Api::Messages {
            let inner = v.get("error").filter(|e| e.is_object()).unwrap_or(&v);
            let code = inner.get("code").and_then(Value::as_u64).and_then(|c| u16::try_from(c).ok()).unwrap_or(500);
            return format!("event: error\n{}", sse_data(&anthropic_error(&v, code).to_string()));
        }
        return named(data);
    }
    let mut renamed = false;
    match api {
        Api::Messages => {
            // message_start: the prompt, and the model
            if let Some(m) = v.get_mut("message").and_then(Value::as_object_mut) {
                if let Some(p) = m.get("usage").and_then(anthropic_prompt) {
                    acc.prompt = Some(p);
                }
                if m.contains_key("model") {
                    m.insert("model".into(), Value::String(model.to_string()));
                    renamed = true;
                }
            }
            // message_delta: the completion so far
            if let Some(u) = v.get("usage") {
                if let Some(c) = u.get("output_tokens").and_then(Value::as_u64) {
                    acc.completion = Some(c);
                }
                if let Some(p) = anthropic_prompt(u) {
                    acc.prompt = Some(p);
                }
            }
            if let Some(d) = v.get("delta") {
                let has = |k: &str| d.get(k).and_then(Value::as_str).is_some_and(|s| !s.is_empty());
                if has("text") || has("thinking") || has("partial_json") {
                    acc.chunks += 1;
                }
            }
        }
        Api::Responses => {
            // response.created … response.completed carry the response; the last one its usage
            if let Some(r) = v.get_mut("response").and_then(Value::as_object_mut) {
                if let Some(u) = r.get("usage") {
                    let n = |k: &str| u.get(k).and_then(Value::as_u64);
                    if let Some(p) = n("input_tokens") {
                        acc.prompt = Some(p);
                    }
                    if let Some(c) = n("output_tokens") {
                        acc.completion = Some(c);
                    }
                }
                if r.contains_key("model") {
                    r.insert("model".into(), Value::String(model.to_string()));
                    renamed = true;
                }
            }
            if typ.ends_with(".delta") && v.get("delta").and_then(Value::as_str).is_some_and(|s| !s.is_empty()) {
                acc.chunks += 1;
            }
        }
        Api::Chat => {}
    }
    if renamed {
        named(&v.to_string())
    } else {
        named(data)
    }
}

/// A whole non-streamed answer: its `model` named as in the list, and its usage.
fn finalize_answer(bytes: &[u8], model: &str, api: Api) -> (Bytes, Option<(u64, u64)>) {
    match serde_json::from_slice::<Value>(bytes) {
        Ok(mut v) if v.is_object() => {
            let usage = usage_of(&v, api);
            if let Some(o) = v.as_object_mut().filter(|o| o.contains_key("model")) {
                o.insert("model".into(), Value::String(model.to_string()));
            }
            (Bytes::from(v.to_string()), usage)
        }
        _ => (Bytes::copy_from_slice(bytes), None),
    }
}

async fn read_up_to(mut body: agent::BodyStream, max: usize, truncate: bool) -> Result<Bytes, String> {
    let mut buf: Vec<u8> = Vec::new();
    while let Some(item) = body.next().await {
        let chunk = item.map_err(|e| e.to_string())?;
        if buf.len() + chunk.len() > max {
            if truncate {
                let room = max - buf.len();
                buf.extend_from_slice(&chunk[..room]);
                break;
            }
            return Err("回答太大了".to_string());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(Bytes::from(buf))
}

// ---------- calling the service ----------

/// An answer whose head is in (2xx). Dropping it cancels the stream and gives the place back.
struct Upstream {
    model: String,
    body: agent::BodyStream,
    _guard: inference::InflightGuard,
}

type ConnFut = Pin<Box<dyn Future<Output = Result<Upstream, ApiErr>> + Send>>;
type AnswerFut = Pin<Box<dyn Future<Output = Result<(String, Bytes), ApiErr>> + Send>>;
type Tx = mpsc::Sender<Result<Bytes, Infallible>>;

async fn connect(app: AppState, cands: Vec<Cand>, suffix: &'static str, body: Bytes, stream: bool) -> Result<Upstream, ApiErr> {
    connect_with(&app, cands, |c| {
        let acct = app.acct(&c.account);
        let body = body.clone();
        async move {
            let Some(acct) = acct else { return Err(ServiceError::NotReady("机器已经不在了".into())) };
            let path = format!("{}{suffix}", c.api_path.trim_end_matches('/'));
            let accept = if stream { "text/event-stream" } else { "application/json" };
            let headers = vec![
                ["content-type".to_string(), "application/json".to_string()],
                ["accept".to_string(), accept.to_string()],
            ];
            agent::service_request(&acct, &c.session, &c.plugin, Method::POST, &path, headers, body, HEAD_TIMEOUT).await
        }
    })
    .await
}

/// Open the request on the least busy candidate; once more on another one when the first fails
/// before a usable head (tunnel gone, plugin not running, 502/503). The recorder belongs to the
/// caller, not to an attempt. Once a head is accepted, even a broken body cannot trigger a retry.
async fn connect_with<F>(app: &AppState, mut left: Vec<Cand>, mut request: impl FnMut(Cand) -> F) -> Result<Upstream, ApiErr>
where
    F: Future<Output = Result<agent::ServiceResponse, ServiceError>>,
{
    let mut retried = false;
    loop {
        let loads: Vec<usize> = left
            .iter()
            .map(|c| inference::inflight_count(app, &c.account, &c.session, &c.plugin))
            .collect();
        let rr = app.openai.rr.fetch_add(1, Ordering::Relaxed);
        let Some(i) = pick(&loads, rr) else { return Err(no_model()) };
        let c = left.remove(i);
        let can_retry = !retried && !left.is_empty();
        let guard = inference::inflight_begin(app, &c.account, &c.session, &c.plugin);
        let model = c.model.clone();
        match request(c).await {
            Ok(resp) => {
                if (resp.status == 502 || resp.status == 503) && can_retry {
                    retried = true;
                    continue;
                }
                if resp.status >= 400 {
                    let b = read_up_to(resp.body, MAX_ERROR_BYTES, true).await.unwrap_or_default();
                    return Err(ApiErr::from_upstream(resp.status, &b));
                }
                return Ok(Upstream { model, body: resp.body, _guard: guard });
            }
            Err(ServiceError::Timeout) => return Err(upstream_timeout()),
            Err(ServiceError::NotReady(t)) | Err(ServiceError::Failed(t)) => {
                if can_retry {
                    retried = true;
                    continue;
                }
                return Err(upstream_error(&t));
            }
        }
    }
}

/// The head and the whole body of a non-streamed answer.
async fn read_answer(fut: ConnFut) -> Result<(String, Bytes), ApiErr> {
    let up = fut.await?;
    let Upstream { model, body, _guard } = up;
    let bytes = read_up_to(body, MAX_ANSWER_BYTES, false).await.map_err(|e| upstream_error(&e))?;
    Ok((model, bytes))
}

// ---------- the requests ----------

struct Prepared {
    api: Api,
    /// The service's path after its API path.
    suffix: &'static str,
    stream: bool,
    client_usage: bool,
    cands: Vec<Cand>,
    body: Bytes,
}

async fn prepare(app: &AppState, body: Body, api: Api, count: bool) -> Result<Prepared, ApiErr> {
    let bytes = axum::body::to_bytes(body, MAX_BODY_BYTES).await.map_err(|_| body_too_large())?;
    let mut v: Value = serde_json::from_slice(&bytes).map_err(|_| bad_request(api.body_hint()))?;
    check_request(&v, api)?;
    let cands = list_candidates(app, false).await;
    if cands.is_empty() {
        return Err(no_model());
    }
    let requested = v.get("model").and_then(Value::as_str).unwrap_or("").to_string();
    let pairs: Vec<(&str, &str)> = cands.iter().map(|c| (c.model.as_str(), c.plugin.as_str())).collect();
    let idx = resolve(&requested, &pairs);
    if idx.is_empty() {
        let mut ids: Vec<String> = cands.iter().map(|c| c.model.clone()).collect();
        ids.sort();
        ids.dedup();
        return Err(model_not_found(&requested, &ids));
    }
    // a Chat stream is asked for its usage; the other shapes report it anyway
    let (stream, client_usage, changed) = if count {
        (false, false, false)
    } else if api == Api::Chat {
        prepare_body(&mut v)
    } else {
        (v.get("stream").and_then(Value::as_bool).unwrap_or(false), false, false)
    };
    let body = if changed { Bytes::from(v.to_string()) } else { bytes };
    let cands: Vec<Cand> = cands.into_iter().enumerate().filter(|(i, _)| idx.contains(i)).map(|(_, c)| c).collect();
    Ok(Prepared { api, suffix: api.path(count), stream, client_usage, cands, body })
}

fn stream_response(rx: mpsc::Receiver<Result<Bytes, Infallible>>, sse: bool) -> Response {
    let mut r = Response::new(Body::from_stream(ReceiverStream::new(rx)));
    let h = r.headers_mut();
    if sse {
        h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/event-stream"));
        h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
        h.insert(HeaderName::from_static("x-accel-buffering"), HeaderValue::from_static("no"));
    } else {
        h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    }
    r
}

/// False when the client has gone.
async fn send(tx: &Tx, b: impl Into<Bytes>) -> bool {
    tx.send(Ok(b.into())).await.is_ok()
}

/// An error inside a stream that has begun, in `api`'s words.
fn sse_error(e: &ApiErr, api: Api) -> String {
    match api {
        Api::Chat => format!("{}data: [DONE]\n\n", sse_data(&e.body.to_string())),
        Api::Messages => format!("event: error\n{}", sse_data(&e.body_for(api).to_string())),
        Api::Responses => {
            // the Responses error event, with OpenAI's error object for the SDKs that look for it
            let inner = &e.body["error"];
            let ev = json!({ "type": "error", "code": inner["code"], "message": inner["message"], "param": null, "error": inner });
            format!("event: error\n{}", sse_data(&ev.to_string()))
        }
    }
}

async fn chat_completions(State(app): State<AppState>, req: Request) -> Response {
    serve(app, req, Api::Chat, false).await
}

async fn messages(State(app): State<AppState>, req: Request) -> Response {
    serve(app, req, Api::Messages, false).await
}

async fn messages_count_tokens(State(app): State<AppState>, req: Request) -> Response {
    serve(app, req, Api::Messages, true).await
}

async fn responses(State(app): State<AppState>, req: Request) -> Response {
    serve(app, req, Api::Responses, false).await
}

async fn responses_input_tokens(State(app): State<AppState>, req: Request) -> Response {
    serve(app, req, Api::Responses, true).await
}

/// A request in `api`'s shape; `count`: a token-counting call (the model's tokenizer answers it,
/// the usage leaves it out).
async fn serve(app: AppState, req: Request, api: Api, count: bool) -> Response {
    let (parts, body) = req.into_parts();
    let token = match authenticate(&app, &parts.headers) {
        Ok(t) => t,
        Err(e) => return e.respond(api),
    };
    let mut rec = if count { Recorder::silent(&app, &token.id) } else { Recorder::new(&app, &token.id) };
    let slot = match take_slot(&app, &token.id) {
        Ok(s) => s,
        Err(e) => {
            rec.error = true;
            return e.respond(api);
        }
    };
    let prep = match prepare(&app, body, api, count).await {
        Ok(p) => p,
        Err(e) => {
            rec.error = true;
            return e.respond(api);
        }
    };
    dispatch(app, prep, rec, slot).await
}

async fn dispatch(app: AppState, prep: Prepared, mut rec: Recorder, slot: Slot) -> Response {
    let Prepared { api, suffix, stream, client_usage, cands, body } = prep;
    let mut conn: ConnFut = Box::pin(connect(app, cands, suffix, body, stream));
    if stream {
        return match tokio::time::timeout(COMMIT_AFTER, &mut conn).await {
            Ok(Ok(up)) => {
                let (tx, rx) = mpsc::channel(16);
                tokio::spawn(pump(up, tx, api, client_usage, rec, slot));
                stream_response(rx, true)
            }
            Ok(Err(e)) => {
                rec.error = true;
                e.respond(api)
            }
            Err(_) => {
                let (tx, rx) = mpsc::channel(16);
                tokio::spawn(pump_pending(conn, tx, api, client_usage, rec, slot));
                stream_response(rx, true)
            }
        };
    }
    let mut full: AnswerFut = Box::pin(read_answer(conn));
    match tokio::time::timeout(COMMIT_AFTER, &mut full).await {
        Ok(Ok((model, bytes))) => {
            let (out, usage) = finalize_answer(&bytes, &model, api);
            rec.usage = usage;
            ([(header::CONTENT_TYPE, "application/json")], out).into_response()
        }
        Ok(Err(e)) => {
            rec.error = true;
            e.respond(api)
        }
        Err(_) => {
            let (tx, rx) = mpsc::channel(16);
            tokio::spawn(answer_pending(full, tx, api, rec, slot));
            stream_response(rx, false)
        }
    }
}

/// Pass a stream on, event by event, until it ends or the client leaves.
async fn pump(mut up: Upstream, tx: Tx, api: Api, client_usage: bool, mut rec: Recorder, _slot: Slot) {
    let model = up.model.clone();
    let mut parser = SseParser::default();
    let mut acc = StreamAcc::default();
    loop {
        tokio::select! {
            _ = tx.closed() => break,
            r = tokio::time::timeout(KEEPALIVE, up.body.next()) => match r {
                Err(_) => {
                    if !send(&tx, Bytes::from_static(b": keep-alive\n\n")).await {
                        break;
                    }
                }
                Ok(None) => break,
                Ok(Some(Err(e))) => {
                    acc.error = true;
                    let _ = send(&tx, sse_error(&upstream_error(&e.to_string()), api)).await;
                    break;
                }
                Ok(Some(Ok(chunk))) => {
                    let mut alive = true;
                    for (event, data) in parser.feed_events(&chunk) {
                        let text = match api {
                            Api::Chat => handle_event(&data, &model, client_usage, &mut acc),
                            Api::Messages | Api::Responses => Some(handle_named(api, &event, &data, &model, &mut acc)),
                        };
                        if let Some(text) = text {
                            if !send(&tx, text).await {
                                alive = false;
                                break;
                            }
                        }
                    }
                    if !alive {
                        break;
                    }
                }
            }
        }
    }
    rec.error |= acc.error;
    rec.usage = acc.usage();
    rec.chunks = acc.chunks;
}

/// The head is late: 200 is sent already; wait for it, with heartbeats, then pass the stream on.
async fn pump_pending(mut conn: ConnFut, tx: Tx, api: Api, client_usage: bool, mut rec: Recorder, slot: Slot) {
    let mut tick = tokio::time::interval(KEEPALIVE);
    let res = loop {
        tokio::select! {
            r = &mut conn => break r,
            _ = tx.closed() => return,
            _ = tick.tick() => {
                if !send(&tx, Bytes::from_static(b": keep-alive\n\n")).await {
                    return;
                }
            }
        }
    };
    match res {
        Ok(up) => pump(up, tx, api, client_usage, rec, slot).await,
        Err(e) => {
            rec.error = true;
            let _ = send(&tx, sse_error(&e, api)).await;
        }
    }
}

/// A non-streamed answer that takes long: 200 with a space every 15 s, then the JSON.
async fn answer_pending(mut full: AnswerFut, tx: Tx, api: Api, mut rec: Recorder, _slot: Slot) {
    let mut tick = tokio::time::interval(KEEPALIVE);
    let res = loop {
        tokio::select! {
            r = &mut full => break r,
            _ = tx.closed() => return,
            _ = tick.tick() => {
                if !send(&tx, Bytes::from_static(b" ")).await {
                    return;
                }
            }
        }
    };
    match res {
        Ok((model, bytes)) => {
            let (out, usage) = finalize_answer(&bytes, &model, api);
            rec.usage = usage;
            let _ = send(&tx, out).await;
        }
        Err(e) => {
            rec.error = true;
            let _ = send(&tx, e.body_for(api).to_string()).await;
        }
    }
}

// ---------- routes ----------

/// `/v1`, outside the login: only an API token counts.
pub fn public_routes() -> Router<AppState> {
    Router::new()
        .route("/v1/models", get(models_list))
        .route("/v1/models/:id", get(models_one))
        .route("/v1/chat/completions", post(chat_completions))
        .route("/v1/messages", post(messages))
        .route("/v1/messages/count_tokens", post(messages_count_tokens))
        .route("/v1/responses", post(responses))
        .route("/v1/responses/input_tokens", post(responses_input_tokens))
        .route("/v1", any(unsupported))
        .route("/v1/", any(unsupported))
        // anything else under /v1 (a wildcard would clash with the routes above)
        .route("/v1/:p1", any(unsupported))
        .route("/v1/:p1/:p2", any(unsupported))
        .route("/v1/:p1/:p2/:p3", any(unsupported))
        .route("/v1/:p1/:p2/:p3/:p4", any(unsupported))
}

/// The token routes of the 「API」 tab, behind the login.
pub fn admin_routes() -> Router<AppState> {
    Router::new()
        .route("/api/openai", get(admin_overview))
        .route("/api/openai/tokens", post(admin_create))
        .route("/api/openai/tokens/:id", patch(admin_rename).delete(admin_delete))
        .route("/api/openai/tokens/:id/revoke", post(admin_revoke))
        .route("/api/openai/tokens/:id/usage", get(admin_usage))
}

/// CORS for `/v1`: any origin may call, the API token is the credential.
/// Use as `middleware::from_fn(openai::cors)`.
pub async fn cors(req: Request, next: Next) -> Response {
    let preflight = req.method() == Method::OPTIONS;
    let asked = req.headers().get(header::ACCESS_CONTROL_REQUEST_HEADERS).cloned();
    let mut res = if preflight {
        let mut r = StatusCode::NO_CONTENT.into_response();
        let h = r.headers_mut();
        h.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("GET, POST, OPTIONS"));
        h.insert(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            asked.unwrap_or_else(|| {
                HeaderValue::from_static("authorization, content-type, x-api-key, anthropic-version, anthropic-beta")
            }),
        );
        h.insert(header::ACCESS_CONTROL_MAX_AGE, HeaderValue::from_static("86400"));
        r
    } else {
        next.run(req).await
    };
    res.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    res
}

// ---------- the 「API」 tab ----------

struct AdminErr(StatusCode, String);

impl IntoResponse for AdminErr {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

fn not_found_token() -> AdminErr {
    AdminErr(StatusCode::NOT_FOUND, "没有这个令牌".into())
}

/// 1-40 characters, unique among the tokens (the one being renamed excepted).
fn validate_name(tokens: &[ApiToken], name: &str, except: Option<&str>) -> Result<String, String> {
    let name = name.trim().to_string();
    let n = name.chars().count();
    if n == 0 {
        return Err("名称不能为空".into());
    }
    if n > MAX_NAME_CHARS {
        return Err(format!("名称最多 {MAX_NAME_CHARS} 个字符"));
    }
    if tokens.iter().any(|t| t.name == name && Some(t.id.as_str()) != except) {
        return Err("已经有叫这个名字的令牌了".into());
    }
    Ok(name)
}

fn sum_days(days: &BTreeMap<String, Counts>, from: &str) -> Counts {
    let mut c = Counts::default();
    for (k, v) in days {
        if k.as_str() >= from {
            c.add(v);
        }
    }
    c
}

fn token_view(t: &ApiToken, u: Option<&TokenUsage>, now: i64, off: FixedOffset) -> Value {
    let empty = TokenUsage::default();
    let u = u.unwrap_or(&empty);
    let today = sum_days(&u.days, &day_key(now, off, 0));
    let last30 = sum_days(&u.days, &day_key(now, off, 29));
    let mut usage = serde_json::to_value(&u.total).unwrap_or_else(|_| json!({}));
    usage["today"] = serde_json::to_value(&today).unwrap_or(Value::Null);
    usage["last30"] = serde_json::to_value(&last30).unwrap_or(Value::Null);
    json!({
        "id": t.id, "name": t.name, "prefix": t.prefix, "created": t.created, "revoked_at": t.revoked_at,
        "last_used": u.last_used, "usage": usage,
    })
}

fn view_of(app: &AppState, t: &ApiToken) -> Value {
    let u = app.openai.usage.lock().unwrap();
    token_view(t, u.tokens.get(&t.id), now_ms(), tz_offset())
}

/// Save a change of the token list; the list as saved comes back into the cache.
fn change_tokens<T>(
    app: &AppState,
    f: impl FnOnce(&mut Vec<ApiToken>) -> Result<T, (StatusCode, String)>,
) -> Result<T, AdminErr> {
    let mut denied = (StatusCode::BAD_REQUEST, String::new());
    let res = app.update_config(|c| match f(&mut c.openai.tokens) {
        Ok(v) => Ok((v, c.openai.tokens.clone())),
        Err(e) => {
            denied = e;
            Err("denied".to_string())
        }
    });
    match res {
        Ok((v, list)) => {
            *app.openai.tokens.lock().unwrap() = list;
            Ok(v)
        }
        Err(e) if e == "denied" => Err(AdminErr(denied.0, denied.1)),
        Err(e) => Err(AdminErr(StatusCode::INTERNAL_SERVER_ERROR, e)),
    }
}

async fn admin_overview(State(app): State<AppState>) -> Json<Value> {
    let cands = list_candidates(&app, true).await;
    let models: Vec<Value> = group_models(&cands)
        .iter()
        .map(|g| {
            let plugin_name = plugins::get(&app, &g.plugin).map(|p| p.name()).unwrap_or_else(|| g.plugin.clone());
            let instances: Vec<Value> = g
                .members
                .iter()
                .map(|&i| {
                    let c = &cands[i];
                    json!({
                        "account": c.account, "session": c.session, "label": c.label,
                        "inflight": inference::inflight_count(&app, &c.account, &c.session, &c.plugin),
                    })
                })
                .collect();
            json!({
                "id": g.id, "plugin": g.plugin, "plugin_name": plugin_name, "instances": instances,
                "n_ctx": g.n_ctx, "vision": g.vision,
            })
        })
        .collect();
    let tokens = app.openai.tokens.lock().unwrap().clone();
    let views: Vec<Value> = tokens.iter().map(|t| view_of(&app, t)).collect();
    Json(json!({ "base_path": "/v1", "tokens": views, "models": models }))
}

#[derive(Deserialize)]
struct NameBody {
    #[serde(default)]
    name: String,
}

async fn admin_create(State(app): State<AppState>, Json(b): Json<NameBody>) -> Result<Json<Value>, AdminErr> {
    let (secret, hash, prefix) = new_token();
    let id = format!("t_{}", auth::random_token(8).to_lowercase());
    let made = change_tokens(&app, |list| {
        if list.len() >= MAX_TOKENS {
            return Err((StatusCode::CONFLICT, format!("最多 {MAX_TOKENS} 个令牌：先删掉不用的")));
        }
        let name = validate_name(list, &b.name, None).map_err(|e| (StatusCode::BAD_REQUEST, e))?;
        let t = ApiToken { id: id.clone(), name, hash, prefix, created: now_ms(), revoked_at: None };
        list.push(t.clone());
        Ok(t)
    })?;
    app.log("info", format!("新建了 API 令牌「{}」", made.name));
    push_event(&app);
    Ok(Json(json!({ "token": secret, "item": view_of(&app, &made) })))
}

async fn admin_rename(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(b): Json<NameBody>,
) -> Result<Json<Value>, AdminErr> {
    let t = change_tokens(&app, |list| {
        let name = validate_name(list, &b.name, Some(id.as_str())).map_err(|e| (StatusCode::BAD_REQUEST, e))?;
        let t = list.iter_mut().find(|t| t.id == id).ok_or((StatusCode::NOT_FOUND, "没有这个令牌".to_string()))?;
        t.name = name;
        Ok(t.clone())
    })?;
    push_event(&app);
    Ok(Json(view_of(&app, &t)))
}

async fn admin_revoke(State(app): State<AppState>, Path(id): Path<String>) -> Result<Json<Value>, AdminErr> {
    let t = change_tokens(&app, |list| {
        let t = list.iter_mut().find(|t| t.id == id).ok_or((StatusCode::NOT_FOUND, "没有这个令牌".to_string()))?;
        if t.revoked_at.is_none() {
            t.revoked_at = Some(now_ms());
        }
        Ok(t.clone())
    })?;
    app.log("info", format!("吊销了 API 令牌「{}」", t.name));
    flush_usage(&app);
    push_event(&app);
    Ok(Json(view_of(&app, &t)))
}

async fn admin_delete(State(app): State<AppState>, Path(id): Path<String>) -> Result<Json<Value>, AdminErr> {
    let name = change_tokens(&app, |list| {
        let pos = list.iter().position(|t| t.id == id).ok_or((StatusCode::NOT_FOUND, "没有这个令牌".to_string()))?;
        if list[pos].revoked_at.is_none() {
            return Err((StatusCode::CONFLICT, "先吊销这个令牌".to_string()));
        }
        Ok(list.remove(pos).name)
    })?;
    app.openai.usage.lock().unwrap().tokens.remove(&id);
    app.openai.hits.lock().unwrap().remove(&id);
    app.log("info", format!("删除了 API 令牌「{name}」的记录"));
    flush_usage(&app);
    push_event(&app);
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct DaysQuery {
    days: Option<i64>,
}

async fn admin_usage(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<DaysQuery>,
) -> Result<Json<Value>, AdminErr> {
    if !app.openai.tokens.lock().unwrap().iter().any(|t| t.id == id) {
        return Err(not_found_token());
    }
    let n = q.days.unwrap_or(30).clamp(1, 90);
    let u = app.openai.usage.lock().unwrap();
    let days = usage_days(u.tokens.get(&id), now_ms(), tz_offset(), n);
    Ok(Json(json!({ "days": days })))
}

/// One entry per day, newest first, empty days included.
fn usage_days(u: Option<&TokenUsage>, now: i64, off: FixedOffset, n: i64) -> Vec<Value> {
    (0..n)
        .map(|ago| {
            let day = day_key(now, off, ago);
            let c = u.and_then(|u| u.days.get(&day)).cloned().unwrap_or_default();
            json!({
                "day": day, "requests": c.requests, "errors": c.errors,
                "prompt_tokens": c.prompt_tokens, "completion_tokens": c.completion_tokens,
            })
        })
        .collect()
}

// ---------- tests ----------

#[cfg(test)]
mod tests {
    use super::*;

    fn tok(id: &str, name: &str, secret: &str, revoked: bool) -> ApiToken {
        ApiToken {
            id: id.into(),
            name: name.into(),
            hash: auth::sha256_hex(secret.as_bytes()),
            prefix: secret.chars().take(12).collect(),
            created: 1,
            revoked_at: revoked.then_some(2),
        }
    }

    #[test]
    fn token_hash_and_verify() {
        let (secret, hash, prefix) = new_token();
        assert!(secret.starts_with("cgk-"));
        assert_eq!(secret.len(), 44);
        assert_eq!(prefix, &secret[..12]);
        assert_eq!(hash, auth::sha256_hex(secret.as_bytes()));
        let t = ApiToken { id: "t_1".into(), name: "a".into(), hash, prefix, created: 1, revoked_at: None };
        let list = vec![t, tok("t_2", "b", "cgk-other", false)];
        assert_eq!(find_token(&list, &secret).map(|t| t.id.as_str()), Some("t_1"));
        assert_eq!(find_token(&list, "cgk-other").map(|t| t.id.as_str()), Some("t_2"));
        assert!(find_token(&list, "cgk-nope").is_none());
        assert!(find_token(&list, "").is_none());
    }

    #[test]
    fn revoked_token_is_refused() {
        let list = vec![tok("t_1", "a", "cgk-x", true)];
        assert!(find_token(&list, "cgk-x").is_none());
    }

    #[test]
    fn token_from_the_headers() {
        let mut h = HeaderMap::new();
        assert!(secret_of(&h).is_none());
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer cgk-abc"));
        assert_eq!(secret_of(&h).as_deref(), Some("cgk-abc"));
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("bearer  cgk-abc "));
        assert_eq!(secret_of(&h).as_deref(), Some("cgk-abc"));
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("Basic abc"));
        assert!(secret_of(&h).is_none());
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer "));
        assert!(secret_of(&h).is_none());
        // Anthropic's clients: x-api-key
        h.insert("x-api-key", HeaderValue::from_static(" cgk-key "));
        assert_eq!(secret_of(&h).as_deref(), Some("cgk-key"));
        // a bearer token goes first
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer cgk-abc"));
        assert_eq!(secret_of(&h).as_deref(), Some("cgk-abc"));
        let mut k = HeaderMap::new();
        k.insert("x-api-key", HeaderValue::from_static(""));
        assert!(secret_of(&k).is_none());
    }

    #[test]
    fn names() {
        let list = vec![tok("t_1", "Cherry", "a", false)];
        assert_eq!(validate_name(&list, "  Chat  ", None).unwrap(), "Chat");
        assert!(validate_name(&list, "", None).is_err());
        assert!(validate_name(&list, "   ", None).is_err());
        assert!(validate_name(&list, &"字".repeat(41), None).is_err());
        assert!(validate_name(&list, &"字".repeat(40), None).is_ok());
        assert!(validate_name(&list, "Cherry", None).is_err());
        assert!(validate_name(&list, "Cherry", Some("t_1")).is_ok());
    }

    #[test]
    fn model_resolution_order() {
        let pairs = [("qwen3-8b", "llama-chat"), ("qwen3-8b", "llama-chat"), ("gemma", "other-chat")];
        // 1. a model id
        assert_eq!(resolve("qwen3-8b", &pairs), vec![0, 1]);
        assert_eq!(resolve("gemma", &pairs), vec![2]);
        // 2. a plugin id
        assert_eq!(resolve("llama-chat", &pairs), vec![0, 1]);
        // a model id wins over a plugin id of the same name
        let tricky = [("other-chat", "llama-chat"), ("x", "other-chat")];
        assert_eq!(resolve("other-chat", &tricky), vec![0]);
        // 4. several models, unknown name
        assert!(resolve("gpt-4o-mini", &pairs).is_empty());
        assert!(resolve("", &pairs).is_empty());
        // 3. one model only: any name
        let one = [("qwen3-8b", "llama-chat"), ("qwen3-8b", "llama-chat")];
        assert_eq!(resolve("gpt-4o-mini", &one), vec![0, 1]);
        assert_eq!(resolve("", &one), vec![0, 1]);
        assert!(resolve("x", &[]).is_empty());
    }

    #[test]
    fn instance_pick() {
        assert_eq!(pick(&[], 0), None);
        assert_eq!(pick(&[3, 1, 2], 0), Some(1));
        assert_eq!(pick(&[3, 1, 2], 7), Some(1));
        // ties take turns
        assert_eq!(pick(&[0, 0, 0], 0), Some(0));
        assert_eq!(pick(&[0, 0, 0], 1), Some(1));
        assert_eq!(pick(&[0, 0, 0], 2), Some(2));
        assert_eq!(pick(&[0, 0, 0], 3), Some(0));
        assert_eq!(pick(&[2, 0, 1, 0], 0), Some(1));
        assert_eq!(pick(&[2, 0, 1, 0], 1), Some(3));
    }

    #[test]
    fn sliding_window() {
        let mut q = VecDeque::new();
        for i in 0..3 {
            assert!(window_check(&mut q, i * 1000, 3, 60_000).is_ok());
        }
        // 4th at 3 s: the oldest frees up at 60 s
        assert_eq!(window_check(&mut q, 3000, 3, 60_000), Err(57));
        // at 60 s the first one is out of the window
        assert!(window_check(&mut q, 60_000, 3, 60_000).is_ok());
        assert_eq!(window_check(&mut q, 60_000, 3, 60_000), Err(1));
        assert!(window_check(&mut q, 61_000, 3, 60_000).is_ok());
    }

    #[test]
    fn inflight_gate() {
        let mut g = Gate::default();
        for _ in 0..4 {
            assert_eq!(gate_enter(&mut g, "a", 4, 6), Ok(()));
        }
        assert_eq!(gate_enter(&mut g, "a", 4, 6), Err(GateDeny::Token));
        assert_eq!(gate_enter(&mut g, "b", 4, 6), Ok(()));
        assert_eq!(gate_enter(&mut g, "b", 4, 6), Ok(()));
        assert_eq!(gate_enter(&mut g, "b", 4, 6), Err(GateDeny::Total));
        gate_leave(&mut g, "a");
        assert_eq!(gate_enter(&mut g, "b", 4, 6), Ok(()));
        for _ in 0..3 {
            gate_leave(&mut g, "a");
        }
        assert!(!g.per.contains_key("a"));
        assert_eq!(g.total, 3);
    }

    #[test]
    fn include_usage_injection() {
        let mut v = json!({ "model": "m", "stream": true, "messages": [] });
        assert_eq!(prepare_body(&mut v), (true, false, true));
        assert_eq!(v["stream_options"]["include_usage"], true);

        let mut v = json!({ "stream": true, "stream_options": { "include_usage": true } });
        assert_eq!(prepare_body(&mut v), (true, true, false));

        let mut v = json!({ "stream": true, "stream_options": { "other": 1 } });
        assert_eq!(prepare_body(&mut v), (true, false, true));
        assert_eq!(v["stream_options"]["other"], 1);
        assert_eq!(v["stream_options"]["include_usage"], true);

        let mut v = json!({ "stream": true, "stream_options": null });
        assert_eq!(prepare_body(&mut v), (true, false, true));
        assert_eq!(v["stream_options"]["include_usage"], true);

        // not a stream: untouched
        let mut v = json!({ "stream": false });
        assert_eq!(prepare_body(&mut v), (false, false, false));
        assert!(v.get("stream_options").is_none());
        let mut v = json!({ "messages": [] });
        assert_eq!(prepare_body(&mut v), (false, false, false));
    }

    #[test]
    fn request_check() {
        for api in [Api::Chat, Api::Messages] {
            assert!(check_request(&json!({ "messages": [] }), api).is_ok());
            assert!(check_request(&json!({ "messages": [1] }), api).is_ok());
            assert!(check_request(&json!({}), api).is_err());
            assert!(check_request(&json!([1, 2]), api).is_err());
            assert!(check_request(&json!({ "messages": "x" }), api).is_err());
            assert!(check_request(&json!({ "input": "x" }), api).is_err());
        }
        let many: Vec<Value> = (0..=MAX_MESSAGES).map(|_| json!({})).collect();
        let e = check_request(&json!({ "messages": many }), Api::Chat).err().unwrap();
        assert_eq!(e.status, StatusCode::BAD_REQUEST);
        // Responses: `input`, a text or a list
        assert!(check_request(&json!({ "input": "你好" }), Api::Responses).is_ok());
        assert!(check_request(&json!({ "input": [{ "role": "user", "content": "x" }] }), Api::Responses).is_ok());
        let e = check_request(&json!({ "messages": [] }), Api::Responses).err().unwrap();
        assert!(e.body["error"]["message"].as_str().unwrap().contains("input"));
        assert!(check_request(&json!({ "input": 3 }), Api::Responses).is_err());
        let e = check_request(&json!({ "input": many }), Api::Responses).err().unwrap();
        assert!(e.body["error"]["message"].as_str().unwrap().starts_with("input 最多"));
    }

    #[test]
    fn sse_parser_splits_anywhere() {
        let text = "data: {\"a\":1}\n\n: comment\r\ndata: x\r\ndata: y\r\n\r\ndata: [DONE]\n\n";
        let mut whole = SseParser::default();
        let all = whole.feed(text.as_bytes());
        assert_eq!(all, vec!["{\"a\":1}", "x\ny", "[DONE]"]);
        // byte by byte gives the same
        let mut p = SseParser::default();
        let mut got = Vec::new();
        for b in text.as_bytes() {
            got.extend(p.feed(&[*b]));
        }
        assert_eq!(got, all);
    }

    fn chunk(content: &str) -> String {
        json!({ "id": "c", "model": "file.gguf", "choices": [{ "index": 0, "delta": { "content": content } }] }).to_string()
    }

    #[test]
    fn stream_counting_with_usage() {
        let usage_chunk = json!({ "model": "file.gguf", "choices": [], "usage": { "prompt_tokens": 12, "completion_tokens": 3 } }).to_string();
        let events = [
            json!({ "choices": [{ "delta": { "role": "assistant" } }] }).to_string(),
            json!({ "choices": [{ "delta": { "reasoning_content": "hm" } }] }).to_string(),
            chunk("a"),
            chunk("b"),
            usage_chunk,
            "[DONE]".to_string(),
        ];
        // the client did not ask for usage: the usage-only chunk is dropped, model rewritten
        let mut acc = StreamAcc::default();
        let sent: Vec<String> = events.iter().filter_map(|e| handle_event(e, "qwen", false, &mut acc)).collect();
        assert_eq!(sent.len(), 5);
        assert!(sent[2].contains("\"model\":\"qwen\""));
        assert_eq!(sent[4], "data: [DONE]\n\n");
        assert_eq!(acc.usage(), Some((12, 3)));
        assert_eq!(acc.chunks, 3);
        assert!(!acc.error);
        // the client asked: it is kept
        let mut acc = StreamAcc::default();
        let sent: Vec<String> = events.iter().filter_map(|e| handle_event(e, "qwen", true, &mut acc)).collect();
        assert_eq!(sent.len(), 6);
    }

    #[test]
    fn stream_cut_counts_chunks() {
        let mut acc = StreamAcc::default();
        for e in [chunk("a"), chunk("b"), chunk(""), chunk("c")] {
            handle_event(&e, "m", false, &mut acc);
        }
        assert_eq!(acc.usage(), None);
        assert_eq!(acc.chunks, 3);
        let (p, c) = acc.usage().unwrap_or((0, acc.chunks));
        assert_eq!((p, c), (0, 3));
    }

    #[test]
    fn stream_error_event() {
        let mut acc = StreamAcc::default();
        let out = handle_event("{\"error\":{\"message\":\"boom\"}}", "m", false, &mut acc);
        assert!(out.unwrap().contains("boom"));
        assert!(acc.error);
        // not JSON: forwarded as it is
        let mut acc = StreamAcc::default();
        assert_eq!(handle_event("hello", "m", false, &mut acc).as_deref(), Some("data: hello\n\n"));
    }

    #[test]
    fn non_stream_usage_and_model() {
        let body = json!({
            "id": "x", "model": "file.gguf",
            "choices": [{ "message": { "role": "assistant", "content": "hi" } }],
            "usage": { "prompt_tokens": 7, "completion_tokens": 2, "total_tokens": 9 }
        })
        .to_string();
        let (out, usage) = finalize_answer(body.as_bytes(), "qwen", Api::Chat);
        assert_eq!(usage, Some((7, 2)));
        let v: Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(v["model"], "qwen");
        assert_eq!(v["choices"][0]["message"]["content"], "hi");
        // not JSON: untouched
        let (out, usage) = finalize_answer(b"plain", "qwen", Api::Chat);
        assert_eq!(&out[..], b"plain");
        assert_eq!(usage, None);
    }

    #[test]
    fn error_shapes() {
        let e = unauthorized(false);
        assert_eq!(e.status, StatusCode::UNAUTHORIZED);
        assert_eq!(e.body["error"]["code"], "invalid_api_key");
        assert_eq!(e.body["error"]["type"], "invalid_request_error");
        assert!(e.body["error"]["param"].is_null());
        assert_eq!(e.body["error"]["message"], "API 令牌无效或已吊销");
        let m = unauthorized(true).body["error"]["message"].as_str().unwrap().to_string();
        assert!(m.contains("Authorization") && m.contains("x-api-key"));

        let e = body_too_large();
        assert_eq!((e.status.as_u16(), e.body["error"]["code"].as_str()), (413, Some("request_too_large")));

        let e = model_not_found("gpt", &["a".to_string(), "b".to_string()]);
        assert_eq!(e.status, StatusCode::NOT_FOUND);
        assert_eq!(e.body["error"]["message"], "没有模型「gpt」。现在可用：a、b");

        let e = no_model();
        assert_eq!((e.status.as_u16(), e.body["error"]["code"].as_str()), (503, Some("no_model_running")));
        assert_eq!(e.body["error"]["type"], "server_error");

        let e = rate_limited(5);
        assert_eq!(e.status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(e.retry_after, Some(5));
        assert_eq!(e.body["error"]["type"], "rate_limit_error");
        assert!(e.body["error"]["message"].as_str().unwrap().contains("120"));
        assert!(too_many_inflight().body["error"]["message"].as_str().unwrap().contains("4"));
        assert_eq!(server_busy().body["error"]["code"], "server_busy");

        let e = upstream_timeout();
        assert_eq!(e.status, StatusCode::GATEWAY_TIMEOUT);
        assert_eq!(e.body["error"]["message"], "模型 600 秒内没有开始回答");
        let e = upstream_error("x");
        assert_eq!(e.status, StatusCode::BAD_GATEWAY);
        assert_eq!(e.body["error"]["message"], "机器上的模型服务出错了：x");
    }

    #[test]
    fn upstream_errors_are_passed_or_wrapped() {
        // llama-server's own error JSON stays as it is
        let own = br#"{"error":{"code":400,"message":"bad","type":"invalid_request_error"}}"#;
        let e = ApiErr::from_upstream(400, own);
        assert_eq!(e.status, StatusCode::BAD_REQUEST);
        assert_eq!(e.body["error"]["message"], "bad");
        assert_eq!(e.body["error"]["code"], 400);
        // not JSON: reworded
        let e = ApiErr::from_upstream(500, b"Internal Server Error");
        assert_eq!(e.status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(e.body["error"]["type"], "server_error");
        assert_eq!(e.body["error"]["message"], "机器上的模型服务出错了：Internal Server Error");
        let e = ApiErr::from_upstream(404, b"");
        assert_eq!(e.body["error"]["type"], "invalid_request_error");
        assert!(e.body["error"]["message"].as_str().unwrap().contains("404"));
        // an error given as a string
        let e = ApiErr::from_upstream(500, br#"{"error":"nope"}"#);
        assert_eq!(e.body["error"]["message"], "nope");
    }

    #[test]
    fn sse_error_ends_with_done() {
        let s = sse_error(&no_model(), Api::Chat);
        assert!(s.starts_with("data: {"));
        assert!(s.ends_with("data: [DONE]\n\n"));
    }

    fn cand(model: &str, plugin: &str, ready_at: i64, n_ctx: Option<u64>) -> Cand {
        Cand {
            account: "default".into(),
            session: "s".into(),
            label: "l".into(),
            plugin: plugin.into(),
            ready_at,
            model: model.into(),
            api_path: "/v1".into(),
            n_ctx,
            vision: None,
        }
    }

    fn request_fixture() -> (AppState, Recorder, Slot) {
        let app = AppState::new(Default::default(), Default::default(), String::new(), String::new());
        app.openai.tokens.lock().unwrap().push(tok("test", "test", "secret", false));
        let rec = Recorder::new(&app, "test");
        let Ok(slot) = take_slot(&app, "test") else { panic!("first request denied") };
        (app, rec, slot)
    }

    fn candidates() -> Vec<Cand> {
        vec![cand("m", "p", 0, None), Cand { session: "other".into(), ..cand("m", "p", 0, None) }]
    }

    fn load_on(app: &AppState, session: &str) -> usize {
        inference::inflight_count(app, "default", session, "p")
    }

    fn assert_finished(app: &AppState, errors: u64, prompt_tokens: u64, completion_tokens: u64) {
        assert_eq!(load_on(app, "s"), 0);
        assert_eq!(load_on(app, "other"), 0);
        assert_eq!(app.openai.gate.lock().unwrap().total, 0);
        assert!(app.openai.gate.lock().unwrap().per.is_empty());
        let usage = app.openai.usage.lock().unwrap();
        assert_eq!(usage.tokens["test"].total, Counts { requests: 1, errors, prompt_tokens, completion_tokens });
    }

    #[tokio::test]
    async fn retry_moves_the_guard_but_counts_one_answer() {
        let (app, rec, slot) = request_fixture();
        let chat = inference::inflight_begin(&app, "default", "s", "p");
        let mut attempts = Vec::new();
        let result = connect_with(&app, candidates(), |c| {
            attempts.push(c.session.clone());
            let (tx, body) = agent::BodyStream::for_test();
            let status = if c.session == "other" {
                tx.send(Ok(Bytes::from_static(b"data: {\"usage\":{\"prompt_tokens\":90,\"completion_tokens\":99}}\n\n"))).unwrap();
                503
            } else {
                assert_eq!(load_on(&app, "other"), 0);
                assert_eq!(load_on(&app, "s"), 2);
                tx.send(Ok(Bytes::from_static(b"data: {\"usage\":{\"prompt_tokens\":3,\"completion_to"))).unwrap();
                tx.send(Ok(Bytes::from_static(b"kens\":7}}\r\n\r\ndata: [DONE]\n\n"))).unwrap();
                200
            };
            std::future::ready(Ok(agent::ServiceResponse { status, headers: vec![], body }))
        })
        .await;
        let Ok(up) = result else { panic!("second instance should answer") };
        assert_eq!(attempts, ["other", "s"]);
        let (tx, mut rx) = mpsc::channel(4);
        pump(up, tx, Api::Chat, false, rec, slot).await;
        assert_eq!(rx.recv().await.unwrap().unwrap().as_ref(), b"data: [DONE]\n\n");
        assert!(rx.recv().await.is_none());
        assert_eq!(load_on(&app, "s"), 1);
        drop(chat);
        assert_finished(&app, 0, 3, 7);
    }

    #[tokio::test]
    async fn a_head_timeout_is_final_and_a_lost_connection_retries_only_once() {
        for timeout in [true, false] {
            let (app, rec, slot) = request_fixture();
            let mut options = candidates();
            options.push(Cand { session: "third".into(), ..cand("m", "p", 0, None) });
            let mut attempts = 0;
            let result = connect_with(&app, options, |_| {
                attempts += 1;
                let err = if timeout { ServiceError::Timeout } else { ServiceError::Failed("lost".into()) };
                std::future::ready(Err(err))
            })
            .await;
            let Err(err) = result else { panic!("unexpected answer") };
            assert_eq!(err.status.as_u16(), if timeout { 504 } else { 502 });
            assert_eq!(attempts, if timeout { 1 } else { 2 });
            assert_eq!(load_on(&app, "third"), 0);
            let (tx, mut rx) = mpsc::channel(4);
            pump_pending(Box::pin(std::future::ready(Err(err))), tx, Api::Messages, false, rec, slot).await;
            let mut errors = 0;
            while let Some(Ok(b)) = rx.recv().await {
                if b.starts_with(b"event: error\n") {
                    errors += 1;
                }
            }
            assert_eq!(errors, 1);
            assert_finished(&app, 1, 0, 0);
        }
    }

    #[tokio::test]
    async fn leaving_before_the_head_releases_the_attempt_and_slot() {
        let (app, rec, slot) = request_fixture();
        let state = app.clone();
        let conn = Box::pin(async move { connect_with(&state, candidates(), |_| std::future::pending()).await });
        let (tx, rx) = mpsc::channel(4);
        let mut task = Box::pin(pump_pending(conn, tx, Api::Chat, false, rec, slot));
        assert!(futures_util::poll!(&mut task).is_pending());
        assert_eq!(load_on(&app, "s"), 1);
        drop(rx);
        task.await;
        assert_finished(&app, 0, 0, 0);
    }

    #[tokio::test]
    async fn a_broken_non_streamed_answer_does_not_try_the_other_instance() {
        let (app, rec, slot) = request_fixture();
        let state = app.clone();
        let conn = Box::pin(async move {
            connect_with(&state, candidates(), |c| {
                assert_eq!(c.session, "s");
                let (tx, body) = agent::BodyStream::for_test();
                tx.send(Ok(Bytes::from_static(b"{\"usage\":"))).unwrap();
                tx.send(Err(std::io::Error::other("lost"))).unwrap();
                std::future::ready(Ok(agent::ServiceResponse { status: 200, headers: vec![], body }))
            })
            .await
        });
        let (tx, mut rx) = mpsc::channel(4);
        answer_pending(Box::pin(read_answer(conn)), tx, Api::Responses, rec, slot).await;
        let mut bytes = Vec::new();
        while let Some(Ok(b)) = rx.recv().await {
            bytes.extend_from_slice(&b);
        }
        let answer: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(answer["error"]["code"], "upstream_error");
        assert_finished(&app, 1, 0, 0);
    }

    #[tokio::test]
    async fn a_cut_stream_releases_both_slots_and_counts_only_the_partial_answer() {
        for upstream_left in [false, true] {
            let (app, rec, slot) = request_fixture();
            let (agent_tx, body) = agent::BodyStream::for_test();
            let up = Upstream {
                model: "m".into(), body,
                _guard: inference::inflight_begin(&app, "default", "s", "p"),
            };
            let (tx, mut rx) = mpsc::channel(4);
            let mut task = Box::pin(pump(up, tx, Api::Chat, false, rec, slot));
            agent_tx.send(Ok(Bytes::from_static(b"data: {\"choices\":[{\"delta\":{\"content\":\"x\"}}]}\n\n"))).unwrap();
            assert!(futures_util::poll!(&mut task).is_pending());
            assert!(rx.try_recv().unwrap().unwrap().starts_with(b"data: {"));
            assert_eq!(load_on(&app, "s"), 1);
            if upstream_left {
                agent_tx.send(Err(std::io::Error::other("lost"))).unwrap();
            } else {
                drop(rx);
            }
            task.await;
            assert!(agent_tx.is_closed());
            assert_finished(&app, u64::from(upstream_left), 0, 1);
        }
    }

    #[test]
    fn models_are_listed_once() {
        let cands = vec![
            cand("b-model", "p", 5000, None),
            cand("a-model", "p", 9000, Some(8192)),
            cand("b-model", "p", 3000, Some(4096)),
        ];
        let g = group_models(&cands);
        assert_eq!(g.len(), 2);
        assert_eq!(g[0].id, "a-model");
        assert_eq!(g[1].id, "b-model");
        assert_eq!(g[1].members, vec![0, 2]);
        assert_eq!(g[1].created, 3);
        assert_eq!(g[1].n_ctx, Some(4096));
        let j = model_json(&g[1]);
        assert_eq!(j["object"], "model");
        assert_eq!(j["owned_by"], "colab-grabber");
        assert_eq!(j["meta"]["instances"], 2);
        // Anthropic's words for the same
        assert_eq!(j["type"], "model");
        assert_eq!(j["display_name"], "b-model");
        assert_eq!(j["created_at"], "1970-01-01T00:00:03Z");
    }

    #[test]
    fn shapes_and_paths() {
        assert_eq!(Api::Chat.path(false), "/chat/completions");
        assert_eq!(Api::Messages.path(false), "/messages");
        assert_eq!(Api::Messages.path(true), "/messages/count_tokens");
        assert_eq!(Api::Responses.path(false), "/responses");
        assert_eq!(Api::Responses.path(true), "/responses/input_tokens");
        let mut h = HeaderMap::new();
        assert_eq!(shape_of(&h), Api::Chat);
        h.insert("anthropic-version", HeaderValue::from_static("2023-06-01"));
        assert_eq!(shape_of(&h), Api::Messages);
    }

    #[test]
    fn sse_parser_keeps_event_names() {
        let text = "event: message_start\ndata: {\"a\":1}\n\n: ping\n\nevent: lost\n\ndata: y\n\n";
        let mut whole = SseParser::default();
        let all = whole.feed_events(text.as_bytes());
        let want = vec![("message_start".to_string(), "{\"a\":1}".to_string()), (String::new(), "y".to_string())];
        assert_eq!(all, want);
        let mut p = SseParser::default();
        let mut got = Vec::new();
        for b in text.as_bytes() {
            got.extend(p.feed_events(&[*b]));
        }
        assert_eq!(got, want);
    }

    /// The stream as llama-server writes it, parsed and passed on as the panel does.
    fn run_named(api: Api, text: &str, acc: &mut StreamAcc) -> Vec<String> {
        let mut p = SseParser::default();
        p.feed_events(text.as_bytes()).iter().map(|(e, d)| handle_named(api, e, d, "qwen", acc)).collect()
    }

    fn ev(name: &str, data: Value) -> String {
        format!("event: {name}\ndata: {data}\n\n")
    }

    #[test]
    fn messages_stream_counting() {
        let start = ev(
            "message_start",
            json!({ "type": "message_start", "message": { "id": "m", "type": "message", "role": "assistant", "content": [],
                "model": "claude-x", "usage": { "cache_read_input_tokens": 5, "input_tokens": 7, "output_tokens": 0 } } }),
        );
        let delta = |t: &str| {
            ev("content_block_delta", json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": t } }))
        };
        let text = [
            start.clone(),
            ev("content_block_start", json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "text", "text": "" } })),
            delta("你"),
            delta("好"),
            delta(""),
            ev("content_block_stop", json!({ "type": "content_block_stop", "index": 0 })),
            ev("message_delta", json!({ "type": "message_delta", "delta": { "stop_reason": "end_turn" }, "usage": { "output_tokens": 4 } })),
            ev("message_stop", json!({ "type": "message_stop" })),
        ]
        .concat();
        let mut acc = StreamAcc::default();
        let sent = run_named(Api::Messages, &text, &mut acc);
        assert_eq!(sent.len(), 8);
        // every event keeps its name; message_start names the model that answered
        assert!(sent[0].starts_with("event: message_start\ndata: {"));
        assert!(sent[0].contains("\"model\":\"qwen\""));
        assert!(sent[2].starts_with("event: content_block_delta\ndata: {"));
        assert!(sent[7].starts_with("event: message_stop\n"));
        assert!(sent.iter().all(|s| s.ends_with("\n\n")));
        // the cached part of the prompt counts
        assert_eq!(acc.usage(), Some((12, 4)));
        assert_eq!(acc.chunks, 2);
        assert!(!acc.error);
        // cut before message_delta: the prompt is known, the completion falls back to the chunks
        let mut acc = StreamAcc::default();
        run_named(Api::Messages, &[start, delta("a"), delta("b"), delta("c")].concat(), &mut acc);
        assert_eq!(acc.usage(), Some((12, 3)));
    }

    #[test]
    fn responses_stream_counting() {
        let resp = |status: &str, usage: Value| json!({ "id": "resp_1", "object": "response", "status": status, "model": "gpt-x", "output": [], "usage": usage });
        let first = ev("response.output_text.delta", json!({ "type": "response.output_text.delta", "delta": "你" }));
        let text = [
            ev("response.created", json!({ "type": "response.created", "response": resp("in_progress", Value::Null) })),
            first.clone(),
            ev("response.reasoning_text.delta", json!({ "type": "response.reasoning_text.delta", "delta": "嗯" })),
            ev("response.output_text.delta", json!({ "type": "response.output_text.delta", "delta": "" })),
            ev(
                "response.completed",
                json!({ "type": "response.completed", "response": resp("completed", json!({ "input_tokens": 20, "output_tokens": 6, "total_tokens": 26 })) }),
            ),
        ]
        .concat();
        let mut acc = StreamAcc::default();
        let sent = run_named(Api::Responses, &text, &mut acc);
        assert_eq!(sent.len(), 5);
        assert!(sent[0].starts_with("event: response.created\n"));
        assert!(sent[0].contains("\"model\":\"qwen\""));
        assert!(sent[4].starts_with("event: response.completed\n"));
        assert!(sent[4].contains("\"model\":\"qwen\""));
        // a delta goes on byte for byte
        assert_eq!(sent[1], first);
        assert_eq!(acc.usage(), Some((20, 6)));
        assert_eq!(acc.chunks, 2);
        assert!(!acc.error);
    }

    #[test]
    fn stream_errors_by_shape() {
        // llama-server inside a Messages stream: `event: error` with its bare error object
        let mut acc = StreamAcc::default();
        let sent = run_named(Api::Messages, &ev("error", json!({ "code": 500, "message": "boom", "type": "server_error" })), &mut acc);
        assert!(acc.error);
        assert!(sent[0].starts_with("event: error\ndata: "));
        let v: Value = serde_json::from_str(sent[0].trim_start_matches("event: error\ndata: ").trim()).unwrap();
        assert_eq!(v, json!({ "type": "error", "error": { "type": "api_error", "message": "boom" } }));
        // inside a Responses stream: `data: {"error": …}`, passed on as it is
        let mut acc = StreamAcc::default();
        let raw = "data: {\"error\":{\"code\":400,\"message\":\"too long\",\"type\":\"exceed_context_size_error\"}}\n\n";
        let sent = run_named(Api::Responses, raw, &mut acc);
        assert!(acc.error);
        assert_eq!(sent[0], raw);
        // not JSON: on as it is, under its name
        let mut acc = StreamAcc::default();
        assert_eq!(handle_named(Api::Messages, "x", "hello", "m", &mut acc), "event: x\ndata: hello\n\n");
        assert!(!acc.error);
        // the panel's own errors once a stream has begun
        let s = sse_error(&no_model(), Api::Messages);
        assert!(s.starts_with("event: error\ndata: {"));
        let v: Value = serde_json::from_str(s.trim_start_matches("event: error\ndata: ").trim()).unwrap();
        assert_eq!(v["type"], "error");
        assert_eq!(v["error"]["type"], "api_error");
        let s = sse_error(&upstream_timeout(), Api::Responses);
        let v: Value = serde_json::from_str(s.trim_start_matches("event: error\ndata: ").trim()).unwrap();
        assert_eq!(v["type"], "error");
        assert_eq!(v["code"], "upstream_timeout");
        assert_eq!(v["error"]["type"], "server_error");
        assert!(!s.contains("[DONE]"));
    }

    #[test]
    fn non_stream_answers_by_shape() {
        let msg = json!({ "id": "m", "type": "message", "model": "claude-x", "content": [{ "type": "text", "text": "hi" }],
            "usage": { "cache_read_input_tokens": 3, "input_tokens": 9, "output_tokens": 2 } })
        .to_string();
        let (out, usage) = finalize_answer(msg.as_bytes(), "qwen", Api::Messages);
        assert_eq!(usage, Some((12, 2)));
        let v: Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(v["model"], "qwen");
        assert_eq!(v["content"][0]["text"], "hi");
        let resp = json!({ "id": "r", "object": "response", "model": "gpt-x", "output": [],
            "usage": { "input_tokens": 10, "output_tokens": 4, "total_tokens": 14 } })
        .to_string();
        let (out, usage) = finalize_answer(resp.as_bytes(), "qwen", Api::Responses);
        assert_eq!(usage, Some((10, 4)));
        assert_eq!(serde_json::from_slice::<Value>(&out).unwrap()["model"], "qwen");
        // a token count: no model is added, no usage
        let (out, usage) = finalize_answer(br#"{"input_tokens":42}"#, "qwen", Api::Messages);
        assert_eq!(usage, None);
        assert_eq!(serde_json::from_slice::<Value>(&out).unwrap(), json!({ "input_tokens": 42 }));
    }

    #[test]
    fn anthropic_error_shapes() {
        let a = |e: ApiErr| e.body_for(Api::Messages);
        let v = a(unauthorized(true));
        assert_eq!(v["type"], "error");
        assert_eq!(v["error"]["type"], "authentication_error");
        assert!(v["error"]["message"].as_str().unwrap().contains("x-api-key"));
        assert_eq!(a(model_not_found("claude-x", &[]))["error"]["type"], "not_found_error");
        assert_eq!(a(body_too_large())["error"]["type"], "request_too_large");
        assert_eq!(a(bad_request("x"))["error"]["type"], "invalid_request_error");
        assert_eq!(a(rate_limited(5))["error"]["type"], "rate_limit_error");
        assert_eq!(a(no_model())["error"]["type"], "api_error");
        assert_eq!(a(upstream_error("x"))["error"]["type"], "api_error");
        assert_eq!(a(upstream_timeout())["error"]["type"], "timeout_error");
        // llama-server's own error keeps its message
        let own = br#"{"error":{"code":400,"message":"the request exceeds the available context size","type":"exceed_context_size_error"}}"#;
        let v = a(ApiErr::from_upstream(400, own));
        assert_eq!(v, json!({ "type": "error", "error": { "type": "invalid_request_error", "message": "the request exceeds the available context size" } }));
        // already Anthropic's: as it is
        let theirs = json!({ "type": "error", "error": { "type": "overloaded_error", "message": "busy" } });
        assert_eq!(anthropic_error(&theirs, 500), theirs);
        // the other shapes keep OpenAI's body
        assert_eq!(no_model().body_for(Api::Responses)["error"]["code"], "no_model_running");
        // the status and Retry-After stay
        let r = rate_limited(5).respond(Api::Messages);
        assert_eq!(r.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(r.headers().get(header::RETRY_AFTER).unwrap(), "5");
    }

    #[test]
    fn days_and_usage_views() {
        let off = FixedOffset::east_opt(8 * 3600).unwrap();
        // 2026-12-13 20:00 UTC is already the 14th at +8
        let now = Utc.with_ymd_and_hms(2026, 12, 13, 20, 0, 0).unwrap().timestamp_millis();
        assert_eq!(day_key(now, off, 0), "2026-12-14");
        assert_eq!(day_key(now, off, 1), "2026-12-13");
        assert_eq!(day_key(now, off, 14), "2026-11-30");

        let mut u = TokenUsage {
            total: Counts { requests: 5, errors: 1, prompt_tokens: 50, completion_tokens: 20 },
            ..TokenUsage::default()
        };
        u.days.insert("2026-12-14".into(), Counts { requests: 2, errors: 0, prompt_tokens: 10, completion_tokens: 4 });
        u.days.insert("2026-12-01".into(), Counts { requests: 3, errors: 1, prompt_tokens: 40, completion_tokens: 16 });
        u.days.insert("2026-10-01".into(), Counts { requests: 9, ..Counts::default() });
        let t = tok("t_1", "n", "cgk-s", false);
        let v = token_view(&t, Some(&u), now, off);
        assert_eq!(v["usage"]["requests"], 5);
        assert_eq!(v["usage"]["today"]["requests"], 2);
        assert_eq!(v["usage"]["last30"]["requests"], 5);
        assert_eq!(v["usage"]["last30"]["prompt_tokens"], 50);
        assert!(v["revoked_at"].is_null());
        assert!(v.get("hash").is_none());

        let days = usage_days(Some(&u), now, off, 3);
        assert_eq!(days.len(), 3);
        assert_eq!(days[0]["day"], "2026-12-14");
        assert_eq!(days[0]["requests"], 2);
        assert_eq!(days[1]["requests"], 0);
    }

    #[test]
    fn the_new_routes_do_not_conflict() {
        let _: axum::Router<crate::state::AppState> = axum::Router::new()
            .merge(crate::chat::routes())
            .merge(admin_routes())
            .merge(public_routes());
    }

    #[test]
    fn usage_file_round_trip() {
        let text = r#"{ "v": 1, "tokens": { "t_1": { "requests": 120, "errors": 3, "prompt_tokens": 51200,
            "completion_tokens": 30210, "last_used": 1765613100000,
            "days": { "2026-12-13": { "requests": 10, "errors": 0, "prompt_tokens": 5120, "completion_tokens": 3021 } } } } }"#;
        let f: UsageFile = serde_json::from_str(text).unwrap();
        let u = &f.tokens["t_1"];
        assert_eq!(u.total.requests, 120);
        assert_eq!(u.last_used, 1765613100000);
        assert_eq!(u.days["2026-12-13"].completion_tokens, 3021);
        let back = serde_json::to_value(&f).unwrap();
        assert_eq!(back["tokens"]["t_1"]["requests"], 120);
        assert_eq!(back["tokens"]["t_1"]["days"]["2026-12-13"]["requests"], 10);
    }
}
