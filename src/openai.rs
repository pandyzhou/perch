//! The OpenAI-compatible API (docs/chat-speech.md §3): bearer tokens, usage counting,
//! `/v1/models`, `/v1/chat/completions` and the token routes of the 「API」 tab.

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
    plugins,
    state::{now_ms, AppState},
};

// ---------- limits (§3.7) ----------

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
/// After this long without a head the panel commits 200 (§3.5).
const COMMIT_AFTER: Duration = Duration::from_secs(20);
/// Heartbeat while nothing arrives.
const KEEPALIVE: Duration = Duration::from_secs(15);
/// The caps of every candidate are fetched at most this long (§3.4).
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

/// The offset notifications use: TZ_OFFSET_HOURS, default +8.
fn tz_offset() -> FixedOffset {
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
    error: bool,
    /// (prompt, completion) from the service's `usage`.
    usage: Option<(u64, u64)>,
    /// Chunks with content, the fallback for a cut stream.
    chunks: u64,
}

impl Recorder {
    fn new(app: &AppState, token: &str) -> Recorder {
        bump(app, token, &Counts { requests: 1, ..Counts::default() }, true);
        Recorder { app: app.clone(), token: token.to_string(), error: false, usage: None, chunks: 0 }
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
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

// ---------- errors (§3.6) ----------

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

impl IntoResponse for ApiErr {
    fn into_response(self) -> Response {
        let mut r = (self.status, Json(self.body)).into_response();
        if let Some(s) = self.retry_after {
            if let Ok(v) = HeaderValue::from_str(&s.to_string()) {
                r.headers_mut().insert(header::RETRY_AFTER, v);
            }
        }
        r
    }
}

fn unauthorized(missing: bool) -> ApiErr {
    let msg = if missing { "请求要带上 Authorization: Bearer <令牌>" } else { "API 令牌无效或已吊销" };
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

// ---------- tokens (§3.2) ----------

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

fn bearer(headers: &HeaderMap) -> Option<String> {
    let v = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, rest) = v.split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("bearer") {
        return None;
    }
    let rest = rest.trim();
    (!rest.is_empty()).then(|| rest.to_string())
}

fn authenticate(app: &AppState, headers: &HeaderMap) -> Result<ApiToken, ApiErr> {
    let Some(secret) = bearer(headers) else { return Err(unauthorized(true)) };
    let tokens = app.openai.tokens.lock().unwrap();
    find_token(&tokens, &secret).cloned().ok_or_else(|| unauthorized(false))
}

// ---------- models (§3.4) ----------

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
            let model = crate::chat::model_id(app, inst).await;
            let caps = if with_caps { Some(crate::chat::caps(app, inst).await) } else { None };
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

fn model_json(g: &ModelGroup) -> Value {
    json!({
        "id": g.id, "object": "model", "created": g.created, "owned_by": "colab-grabber",
        "meta": { "plugin": g.plugin, "instances": g.members.len(), "n_ctx": g.n_ctx, "vision": g.vision }
    })
}

async fn models_list(State(app): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = authenticate(&app, &headers) {
        return e.into_response();
    }
    let cands = list_candidates(&app, true).await;
    let data: Vec<Value> = group_models(&cands).iter().map(model_json).collect();
    Json(json!({ "object": "list", "data": data })).into_response()
}

async fn models_one(State(app): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> Response {
    if let Err(e) = authenticate(&app, &headers) {
        return e.into_response();
    }
    let cands = list_candidates(&app, true).await;
    let groups = group_models(&cands);
    match groups.iter().find(|g| g.id == id) {
        Some(g) => Json(model_json(g)).into_response(),
        None => {
            let ids: Vec<String> = groups.iter().map(|g| g.id.clone()).collect();
            model_not_found(&id, &ids).into_response()
        }
    }
}

async fn unsupported() -> Response {
    ApiErr::new(
        404,
        "invalid_request_error",
        "unsupported_endpoint",
        "这个接口只提供对话：/v1/chat/completions 和 /v1/models",
    )
    .into_response()
}

// ---------- the request body (§3.5) ----------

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

/// Check the parsed request: an object with a `messages` list of at most 2000.
fn check_request(v: &Value) -> Result<(), ApiErr> {
    match v.get("messages").and_then(Value::as_array) {
        Some(m) if v.is_object() => {
            if m.len() > MAX_MESSAGES {
                Err(bad_request(&format!("messages 最多 {MAX_MESSAGES} 条")))
            } else {
                Ok(())
            }
        }
        _ => Err(bad_request("请求体要是 JSON 对象，并带上 messages 列表")),
    }
}

// ---------- reading the service's answer ----------

/// Splits an event stream into the `data` of each event. Chunks may end anywhere; `\n` and
/// `\r\n` both count; comment lines are dropped.
#[derive(Default)]
struct SseParser {
    buf: Vec<u8>,
    data: Vec<String>,
}

impl SseParser {
    fn push(&mut self, chunk: &[u8]) -> Vec<String> {
        self.buf.extend_from_slice(chunk);
        let mut out = Vec::new();
        while let Some(pos) = self.buf.iter().position(|&b| b == b'\n') {
            let mut line: Vec<u8> = self.buf.drain(..=pos).collect();
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            if line.is_empty() {
                if !self.data.is_empty() {
                    out.push(self.data.join("\n"));
                    self.data.clear();
                }
            } else if line[0] == b':' {
                // comment
            } else if let Some(rest) = line.strip_prefix(b"data:") {
                let rest = rest.strip_prefix(b" ").unwrap_or(rest);
                self.data.push(String::from_utf8_lossy(rest).into_owned());
            }
        }
        out
    }
}

/// What a stream showed so far.
#[derive(Default, Debug)]
struct StreamAcc {
    usage: Option<(u64, u64)>,
    /// Chunks with content or reasoning.
    chunks: u64,
    error: bool,
}

/// `usage.prompt_tokens` and `usage.completion_tokens` of an answer or chunk.
fn usage_of(v: &Value) -> Option<(u64, u64)> {
    let u = v.get("usage")?;
    let p = u.get("prompt_tokens")?.as_u64()?;
    let c = u.get("completion_tokens").and_then(Value::as_u64).unwrap_or(0);
    Some((p, c))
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
    if let Some(u) = usage_of(&v) {
        acc.usage = Some(u);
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

/// A whole non-streamed answer: `model` rewritten, and its usage.
fn finalize_answer(bytes: &[u8], model: &str) -> (Bytes, Option<(u64, u64)>) {
    match serde_json::from_slice::<Value>(bytes) {
        Ok(mut v) if v.is_object() => {
            let usage = usage_of(&v);
            if let Some(o) = v.as_object_mut() {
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
    _guard: crate::chat::InflightGuard,
}

type ConnFut = Pin<Box<dyn Future<Output = Result<Upstream, ApiErr>> + Send>>;
type AnswerFut = Pin<Box<dyn Future<Output = Result<(String, Bytes), ApiErr>> + Send>>;
type Tx = mpsc::Sender<Result<Bytes, Infallible>>;

/// Open the request on the least busy candidate; once more on another one when the first fails
/// before a head (tunnel gone, plugin not running, 502/503).
async fn connect(app: AppState, cands: Vec<Cand>, body: Bytes, stream: bool) -> Result<Upstream, ApiErr> {
    let mut left = cands;
    let mut retried = false;
    loop {
        let loads: Vec<usize> = left
            .iter()
            .map(|c| crate::chat::inflight_count(&app, &c.account, &c.session, &c.plugin))
            .collect();
        let rr = app.openai.rr.fetch_add(1, Ordering::Relaxed);
        let Some(i) = pick(&loads, rr) else { return Err(no_model()) };
        let c = left.remove(i);
        let can_retry = !retried && !left.is_empty();
        let guard = crate::chat::inflight_begin(&app, &c.account, &c.session, &c.plugin);
        let Some(acct) = app.acct(&c.account) else {
            if can_retry {
                retried = true;
                continue;
            }
            return Err(upstream_error("机器已经不在了"));
        };
        let path = format!("{}/chat/completions", c.api_path.trim_end_matches('/'));
        let accept = if stream { "text/event-stream" } else { "application/json" };
        let headers = vec![
            ["content-type".to_string(), "application/json".to_string()],
            ["accept".to_string(), accept.to_string()],
        ];
        let model = c.model.clone();
        let res = agent::service_request(&acct, &c.session, &c.plugin, Method::POST, &path, headers, body.clone(), HEAD_TIMEOUT).await;
        match res {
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

// ---------- /v1/chat/completions ----------

struct Prepared {
    stream: bool,
    client_usage: bool,
    cands: Vec<Cand>,
    body: Bytes,
}

async fn prepare(app: &AppState, body: Body) -> Result<Prepared, ApiErr> {
    let bytes = axum::body::to_bytes(body, MAX_BODY_BYTES).await.map_err(|_| body_too_large())?;
    let mut v: Value = serde_json::from_slice(&bytes)
        .map_err(|_| bad_request("请求体要是 JSON 对象，并带上 messages 列表"))?;
    check_request(&v)?;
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
    let (stream, client_usage, changed) = prepare_body(&mut v);
    let body = if changed { Bytes::from(v.to_string()) } else { bytes };
    let cands: Vec<Cand> = cands.into_iter().enumerate().filter(|(i, _)| idx.contains(i)).map(|(_, c)| c).collect();
    Ok(Prepared { stream, client_usage, cands, body })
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

fn sse_error(e: &ApiErr) -> String {
    format!("{}data: [DONE]\n\n", sse_data(&e.body.to_string()))
}

async fn chat_completions(State(app): State<AppState>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let token = match authenticate(&app, &parts.headers) {
        Ok(t) => t,
        Err(e) => return e.into_response(),
    };
    let mut rec = Recorder::new(&app, &token.id);
    let slot = match take_slot(&app, &token.id) {
        Ok(s) => s,
        Err(e) => {
            rec.error = true;
            return e.into_response();
        }
    };
    let prep = match prepare(&app, body).await {
        Ok(p) => p,
        Err(e) => {
            rec.error = true;
            return e.into_response();
        }
    };
    dispatch(app, prep, rec, slot).await
}

async fn dispatch(app: AppState, prep: Prepared, mut rec: Recorder, slot: Slot) -> Response {
    let Prepared { stream, client_usage, cands, body } = prep;
    let mut conn: ConnFut = Box::pin(connect(app, cands, body, stream));
    if stream {
        return match tokio::time::timeout(COMMIT_AFTER, &mut conn).await {
            Ok(Ok(up)) => {
                let (tx, rx) = mpsc::channel(16);
                tokio::spawn(pump(up, tx, client_usage, rec, slot));
                stream_response(rx, true)
            }
            Ok(Err(e)) => {
                rec.error = true;
                e.into_response()
            }
            Err(_) => {
                let (tx, rx) = mpsc::channel(16);
                tokio::spawn(pump_pending(conn, tx, client_usage, rec, slot));
                stream_response(rx, true)
            }
        };
    }
    let mut full: AnswerFut = Box::pin(read_answer(conn));
    match tokio::time::timeout(COMMIT_AFTER, &mut full).await {
        Ok(Ok((model, bytes))) => {
            let (out, usage) = finalize_answer(&bytes, &model);
            rec.usage = usage;
            ([(header::CONTENT_TYPE, "application/json")], out).into_response()
        }
        Ok(Err(e)) => {
            rec.error = true;
            e.into_response()
        }
        Err(_) => {
            let (tx, rx) = mpsc::channel(16);
            tokio::spawn(answer_pending(full, tx, rec, slot));
            stream_response(rx, false)
        }
    }
}

/// Pass a stream on, event by event, until it ends or the client leaves.
async fn pump(mut up: Upstream, tx: Tx, client_usage: bool, mut rec: Recorder, _slot: Slot) {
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
                    let _ = send(&tx, sse_error(&upstream_error(&e.to_string()))).await;
                    break;
                }
                Ok(Some(Ok(chunk))) => {
                    let mut alive = true;
                    for data in parser.push(&chunk) {
                        if let Some(text) = handle_event(&data, &model, client_usage, &mut acc) {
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
    rec.usage = acc.usage;
    rec.chunks = acc.chunks;
}

/// The head is late: 200 is sent already; wait for it, with heartbeats, then pass the stream on.
async fn pump_pending(mut conn: ConnFut, tx: Tx, client_usage: bool, mut rec: Recorder, slot: Slot) {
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
        Ok(up) => pump(up, tx, client_usage, rec, slot).await,
        Err(e) => {
            rec.error = true;
            let _ = send(&tx, sse_error(&e)).await;
        }
    }
}

/// A non-streamed answer that takes long: 200 with a space every 15 s, then the JSON.
async fn answer_pending(mut full: AnswerFut, tx: Tx, mut rec: Recorder, _slot: Slot) {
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
            let (out, usage) = finalize_answer(&bytes, &model);
            rec.usage = usage;
            let _ = send(&tx, out).await;
        }
        Err(e) => {
            rec.error = true;
            let _ = send(&tx, e.body.to_string()).await;
        }
    }
}

// ---------- routes ----------

/// `/v1` (§3.1), outside the login: only a bearer token counts.
pub fn public_routes() -> Router<AppState> {
    Router::new()
        .route("/v1/models", get(models_list))
        .route("/v1/models/:id", get(models_one))
        .route("/v1/chat/completions", post(chat_completions))
        .route("/v1", any(unsupported))
        .route("/v1/", any(unsupported))
        // anything else under /v1 (a wildcard would clash with the routes above)
        .route("/v1/:p1", any(unsupported))
        .route("/v1/:p1/:p2", any(unsupported))
        .route("/v1/:p1/:p2/:p3", any(unsupported))
        .route("/v1/:p1/:p2/:p3/:p4", any(unsupported))
}

/// The token routes of the 「API」 tab (§3.2, §3.9), behind the login.
pub fn admin_routes() -> Router<AppState> {
    Router::new()
        .route("/api/openai", get(admin_overview))
        .route("/api/openai/tokens", post(admin_create))
        .route("/api/openai/tokens/:id", patch(admin_rename).delete(admin_delete))
        .route("/api/openai/tokens/:id/revoke", post(admin_revoke))
        .route("/api/openai/tokens/:id/usage", get(admin_usage))
}

/// CORS for `/v1` (§3.8): any origin may call, a bearer token is the credential.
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
            asked.unwrap_or_else(|| HeaderValue::from_static("authorization, content-type")),
        );
        h.insert(header::ACCESS_CONTROL_MAX_AGE, HeaderValue::from_static("86400"));
        r
    } else {
        next.run(req).await
    };
    res.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    res
}

// ---------- the 「API」 tab (§3.9) ----------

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
                        "inflight": crate::chat::inflight_count(&app, &c.account, &c.session, &c.plugin),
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
    fn bearer_parsing() {
        let mut h = HeaderMap::new();
        assert!(bearer(&h).is_none());
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer cgk-abc"));
        assert_eq!(bearer(&h).as_deref(), Some("cgk-abc"));
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("bearer  cgk-abc "));
        assert_eq!(bearer(&h).as_deref(), Some("cgk-abc"));
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("Basic abc"));
        assert!(bearer(&h).is_none());
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer "));
        assert!(bearer(&h).is_none());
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
        assert!(check_request(&json!({ "messages": [] })).is_ok());
        assert!(check_request(&json!({ "messages": [1] })).is_ok());
        assert!(check_request(&json!({})).is_err());
        assert!(check_request(&json!([1, 2])).is_err());
        assert!(check_request(&json!({ "messages": "x" })).is_err());
        let many: Vec<Value> = (0..=MAX_MESSAGES).map(|_| json!({})).collect();
        let e = check_request(&json!({ "messages": many })).err().unwrap();
        assert_eq!(e.status, StatusCode::BAD_REQUEST);
    }

    #[test]
    fn sse_parser_splits_anywhere() {
        let text = "data: {\"a\":1}\n\n: comment\r\ndata: x\r\ndata: y\r\n\r\ndata: [DONE]\n\n";
        let mut whole = SseParser::default();
        let all = whole.push(text.as_bytes());
        assert_eq!(all, vec!["{\"a\":1}", "x\ny", "[DONE]"]);
        // byte by byte gives the same
        let mut p = SseParser::default();
        let mut got = Vec::new();
        for b in text.as_bytes() {
            got.extend(p.push(&[*b]));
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
        assert_eq!(acc.usage, Some((12, 3)));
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
        assert_eq!(acc.usage, None);
        assert_eq!(acc.chunks, 3);
        let (p, c) = acc.usage.unwrap_or((0, acc.chunks));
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
        let (out, usage) = finalize_answer(body.as_bytes(), "qwen");
        assert_eq!(usage, Some((7, 2)));
        let v: Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(v["model"], "qwen");
        assert_eq!(v["choices"][0]["message"]["content"], "hi");
        // not JSON: untouched
        let (out, usage) = finalize_answer(b"plain", "qwen");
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
        assert!(unauthorized(true).body["error"]["message"].as_str().unwrap().contains("Authorization"));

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
        let s = sse_error(&no_model());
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
