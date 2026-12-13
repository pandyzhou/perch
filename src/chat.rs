//! The chat engine (docs/architecture.md): conversations, presets, attachments, the browser
//! API, generations owned by the panel, caps and the model id.
//!
//! Some public items are only used by openai.rs (the API) or by tests.
use std::{
    collections::{HashMap, HashSet},
    convert::Infallible,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{
    body::{Body, Bytes},
    extract::{Path as AxPath, Query, State},
    http::{header, HeaderName, HeaderValue, Method, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    routing::{get, patch, post},
    Json, Router,
};
use futures_util::{stream::BoxStream, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tokio::sync::broadcast;

use crate::{
    agent::{self, BodyStream, ReadyInstance, ServiceError, ServiceResponse},
    library, plugins,
    state::{now_ms, AppState},
};

// ---------- limits ----------

const MAX_RUNNING: usize = 8;
const HEAD_TIMEOUT: Duration = Duration::from_secs(600);
const MAX_TEXT_CHARS: usize = 100_000;
const MAX_SYSTEM_CHARS: usize = 20_000;
const MAX_ANSWER_CHARS: usize = 400_000;
const MAX_VARIANTS: usize = 10;
const MAX_MESSAGES: usize = 500;
const MAX_CONV_BYTES: usize = 8 << 20;
const MAX_IMAGE_BYTES: u64 = 20 << 20;
const MAX_IMAGES: usize = 8;
const SENT_IMAGES: usize = 16;
const SAVE_EVERY: Duration = Duration::from_secs(2);
const GEN_KEEP: Duration = Duration::from_secs(60);
const MAX_PRESETS: usize = 200;
const MAX_OPTIONS_BYTES: usize = 16 * 1024;
const EVENT_GAP_MS: i64 = 500;

const MSG_BUSY: &str = "这个对话正在回答：先停止，或者等它答完";
const MSG_NO_VISION: &str =
    "这个模型不能看图：去掉图片再发；要看图，换一个能看图的模型（llama.cpp 还要配 mmproj 文件）后重新部署";
const MSG_EMPTY: &str = "先写点什么";
const MSG_TOO_LONG: &str = "这个对话太长了：新开一个对话吧";
const MSG_LOST: &str = "和机器的连接断开了，回答不完整";
const MSG_RESTART: &str = "面板重启过，回答没有完成";
const MSG_TRUNCATED: &str = "回答太长，面板截断了";
const MSG_IMAGE_TYPE: &str = "只能发 PNG、JPG、WebP、GIF 图片";

// ---------- errors ----------

/// An error answer: status and the text of `{"error": …}`.
#[derive(Debug)]
pub struct ApiErr(StatusCode, String);

impl IntoResponse for ApiErr {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

fn err(code: StatusCode, msg: impl Into<String>) -> ApiErr {
    ApiErr(code, msg.into())
}

fn bad(msg: impl Into<String>) -> ApiErr {
    err(StatusCode::BAD_REQUEST, msg)
}

fn conflict(msg: impl Into<String>) -> ApiErr {
    err(StatusCode::CONFLICT, msg)
}

fn not_found(msg: impl Into<String>) -> ApiErr {
    err(StatusCode::NOT_FOUND, msg)
}

fn internal(e: impl std::fmt::Display) -> ApiErr {
    err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
}

// ---------- data model ----------

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Image {
    pub file: String,
    pub name: String,
    pub lib: Option<String>,
    pub w: u32,
    pub h: u32,
    pub size: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Variant {
    pub content: String,
    pub reasoning: String,
    /// streaming, done, stopped, error, interrupted
    pub status: String,
    pub gen: Option<String>,
    pub plugin: String,
    pub model: String,
    /// `account/session`
    pub machine: String,
    pub started: i64,
    pub ended: Option<i64>,
    pub first_token_ms: Option<i64>,
    pub reasoning_ms: Option<i64>,
    pub finish: Option<String>,
    pub usage: Option<Value>,
    pub speed: Option<Value>,
    pub options: Value,
    pub thinking: Value,
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct UserMsg {
    pub id: String,
    pub at: i64,
    pub text: String,
    pub images: Vec<Image>,
    pub edited: Option<i64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct AsstMsg {
    pub id: String,
    pub at: i64,
    pub active: usize,
    pub variants: Vec<Variant>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "role", rename_all = "lowercase")]
pub enum Message {
    User(UserMsg),
    Assistant(AsstMsg),
}

impl Message {
    pub fn id(&self) -> &str {
        match self {
            Message::User(u) => &u.id,
            Message::Assistant(a) => &a.id,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Conversation {
    pub v: u32,
    pub id: String,
    pub title: String,
    pub created: i64,
    pub updated: i64,
    pub plugin: String,
    pub system: String,
    pub params: Value,
    pub thinking: Value,
    pub messages: Vec<Message>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Summary {
    pub id: String,
    pub title: String,
    pub created: i64,
    pub updated: i64,
    pub plugin: String,
    pub model: String,
    pub count: usize,
    pub preview: String,
    pub gen: Option<String>,
}

/// What the in-memory index keeps per conversation.
#[derive(Clone)]
struct Entry {
    sum: Summary,
    bytes: usize,
    files: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
struct Preset {
    id: String,
    name: String,
    system: String,
    created: i64,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct PresetFile {
    v: u32,
    items: Vec<Preset>,
}

// ---------- state ----------

type Ev = (String, String);

/// One generation: the panel's request for one variant.
struct Gen {
    id: String,
    conv: String,
    msg: String,
    tx: broadcast::Sender<Ev>,
    cancel: tokio::sync::Notify,
    state: Mutex<GenState>,
}

#[derive(Default)]
struct GenState {
    content: String,
    reasoning: String,
    fin: Option<Ev>,
}

impl Gen {
    fn new(id: &str, conv: &str, msg: &str) -> Arc<Gen> {
        let (tx, _) = broadcast::channel(8192);
        Arc::new(Gen {
            id: id.to_string(),
            conv: conv.to_string(),
            msg: msg.to_string(),
            tx,
            cancel: tokio::sync::Notify::new(),
            state: Mutex::new(GenState::default()),
        })
    }

    /// Add text and tell the subscribers, under one lock so a late subscriber misses nothing.
    fn push(&self, c: &str, r: &str) {
        if c.is_empty() && r.is_empty() {
            return;
        }
        let mut st = self.state.lock().unwrap();
        st.content.push_str(c);
        st.reasoning.push_str(r);
        let mut d = Map::new();
        d.insert("gen".into(), json!(self.id));
        if !c.is_empty() {
            d.insert("c".into(), json!(c));
        }
        if !r.is_empty() {
            d.insert("r".into(), json!(r));
        }
        let _ = self.tx.send(("delta".into(), Value::Object(d).to_string()));
    }

    fn sync_of(&self, st: &GenState) -> Ev {
        let d = json!({ "gen": self.id, "content": st.content, "reasoning": st.reasoning });
        ("sync".into(), d.to_string())
    }

    fn sync_event(&self) -> Ev {
        let st = self.state.lock().unwrap();
        self.sync_of(&st)
    }

    /// The events a late subscriber starts with, and a receiver unless the gen ended.
    fn subscribe_late(&self) -> (Vec<Ev>, Option<broadcast::Receiver<Ev>>) {
        let st = self.state.lock().unwrap();
        let mut first = vec![self.sync_of(&st)];
        match &st.fin {
            Some(fin) => {
                first.push(fin.clone());
                (first, None)
            }
            None => (first, Some(self.tx.subscribe())),
        }
    }

    fn finish(&self, ev: Ev) {
        let mut st = self.state.lock().unwrap();
        st.fin = Some(ev.clone());
        let _ = self.tx.send(ev);
    }

    fn ended(&self) -> bool {
        self.state.lock().unwrap().fin.is_some()
    }
}

/// The engine's own state (index, running gens, open requests).
#[derive(Default)]
pub struct ChatState {
    index: Mutex<HashMap<String, Entry>>,
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    presets_lock: tokio::sync::Mutex<()>,
    /// conversation id -> gen id, of the gens running now
    running: Mutex<HashMap<String, String>>,
    gens: Mutex<HashMap<String, Arc<Gen>>>,
    inflight: Mutex<HashMap<String, usize>>,
    caps_cache: Mutex<HashMap<String, (String, Caps)>>,
    model_cache: Mutex<HashMap<String, (String, String)>>,
    /// conversation id -> (time of the last `chat` event, a delayed one is waiting)
    last_event: Mutex<HashMap<String, (i64, bool)>>,
}

// ---------- paths ----------

fn chat_root(app: &AppState) -> PathBuf {
    app.data_dir.join("chat")
}

fn conv_dir(app: &AppState) -> PathBuf {
    chat_root(app).join("conversations")
}

fn conv_path(app: &AppState, id: &str) -> PathBuf {
    conv_dir(app).join(format!("{id}.json"))
}

fn files_dir(app: &AppState) -> PathBuf {
    chat_root(app).join("files")
}

fn thumbs_dir(app: &AppState) -> PathBuf {
    chat_root(app).join(".thumbs")
}

fn presets_path(app: &AppState) -> PathBuf {
    chat_root(app).join("presets.json")
}

fn valid_conv_id(id: &str) -> bool {
    id.len() > 2 && id.len() <= 40 && id.starts_with("c_") && id[2..].chars().all(|c| c.is_ascii_alphanumeric())
}

fn valid_file_name(n: &str) -> bool {
    let Some((stem, ext)) = n.split_once('.') else { return false };
    stem.len() == 32
        && stem.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
        && matches!(ext, "png" | "jpg" | "webp" | "gif")
}

/// Write through a temporary file and a rename.
fn write_atomic(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension(format!("tmp{}", crate::auth::random_token(6)));
    std::fs::write(&tmp, data)?;
    match std::fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

async fn write_atomic_async(path: PathBuf, data: Vec<u8>) -> Result<(), ApiErr> {
    tokio::task::spawn_blocking(move || {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        write_atomic(&path, &data)
    })
    .await
    .map_err(internal)?
    .map_err(internal)
}

// ---------- index and locks ----------

fn lock_of(app: &AppState, id: &str) -> Arc<tokio::sync::Mutex<()>> {
    app.chat.locks.lock().unwrap().entry(id.to_string()).or_default().clone()
}

fn flat(s: &str, max: usize) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect()
}

fn preview_of(conv: &Conversation) -> String {
    match conv.messages.last() {
        Some(Message::User(u)) => flat(&u.text, 60),
        Some(Message::Assistant(a)) => a.variants.get(a.active).map(|v| flat(&v.content, 60)).unwrap_or_default(),
        None => String::new(),
    }
}

fn model_of(conv: &Conversation) -> String {
    for m in conv.messages.iter().rev() {
        if let Message::Assistant(a) = m {
            if let Some(v) = a.variants.get(a.active) {
                if !v.model.is_empty() {
                    return v.model.clone();
                }
            }
        }
    }
    String::new()
}

fn all_images(conv: &Conversation) -> Vec<Image> {
    let mut out = Vec::new();
    for m in &conv.messages {
        if let Message::User(u) = m {
            out.extend(u.images.iter().cloned());
        }
    }
    out
}

fn entry_of(conv: &Conversation, bytes: usize) -> Entry {
    Entry {
        sum: Summary {
            id: conv.id.clone(),
            title: conv.title.clone(),
            created: conv.created,
            updated: conv.updated,
            plugin: conv.plugin.clone(),
            model: model_of(conv),
            count: conv.messages.len(),
            preview: preview_of(conv),
            gen: None,
        },
        bytes,
        files: all_images(conv).into_iter().map(|i| i.file).collect(),
    }
}

fn index_put(app: &AppState, conv: &Conversation, bytes: usize) {
    let e = entry_of(conv, bytes);
    app.chat.index.lock().unwrap().insert(conv.id.clone(), e);
}

fn gen_of(app: &AppState, conv_id: &str) -> Option<String> {
    app.chat.running.lock().unwrap().get(conv_id).cloned()
}

fn summary_of(app: &AppState, id: &str) -> Option<Summary> {
    let mut s = app.chat.index.lock().unwrap().get(id).map(|e| e.sum.clone())?;
    s.gen = gen_of(app, id);
    Some(s)
}

fn list_page(app: &AppState, q: &str, offset: usize, limit: usize) -> (usize, Vec<Summary>) {
    let q = q.trim().to_lowercase();
    let mut items: Vec<Summary> = {
        let idx = app.chat.index.lock().unwrap();
        idx.values()
            .filter(|e| q.is_empty() || e.sum.title.to_lowercase().contains(&q))
            .map(|e| e.sum.clone())
            .collect()
    };
    items.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.id.cmp(&b.id)));
    let total = items.len();
    let mut page: Vec<Summary> = items.into_iter().skip(offset).take(limit).collect();
    for s in &mut page {
        s.gen = gen_of(app, &s.id);
    }
    (total, page)
}

// ---------- reading and writing conversations ----------

async fn read_conv(app: &AppState, id: &str) -> Result<Conversation, ApiErr> {
    if !valid_conv_id(id) {
        return Err(not_found("找不到这个对话"));
    }
    let bytes = match tokio::fs::read(conv_path(app, id)).await {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(not_found("找不到这个对话")),
        Err(e) => return Err(internal(e)),
    };
    serde_json::from_slice(&bytes).map_err(|e| internal(format!("对话文件读不了：{e}")))
}

/// Write a conversation and update the index. The caller holds the conversation's lock.
async fn write_conv(app: &AppState, conv: &Conversation) -> Result<(), ApiErr> {
    let data = serde_json::to_vec(conv).map_err(internal)?;
    let len = data.len();
    write_atomic_async(conv_path(app, &conv.id), data).await?;
    index_put(app, conv, len);
    Ok(())
}

/// Read, change, write, under the conversation's lock; tells open pages.
async fn modify<T, F>(app: &AppState, id: &str, f: F) -> Result<T, ApiErr>
where
    F: FnOnce(&mut Conversation) -> Result<T, ApiErr> + Send,
    T: Send,
{
    let lock = lock_of(app, id);
    let _g = lock.lock().await;
    let mut conv = read_conv(app, id).await?;
    let out = f(&mut conv)?;
    conv.updated = now_ms();
    write_conv(app, &conv).await?;
    notify(app, id, false);
    Ok(out)
}

/// The engine saves a streamed variant: only that variant is replaced.
async fn save_variant(app: &AppState, conv_id: &str, msg_id: &str, idx: usize, v: Variant) -> Option<Message> {
    let lock = lock_of(app, conv_id);
    let _g = lock.lock().await;
    let mut conv = read_conv(app, conv_id).await.ok()?;
    let mut saved = None;
    for m in conv.messages.iter_mut() {
        if let Message::Assistant(a) = m {
            if a.id == msg_id && idx < a.variants.len() {
                a.variants[idx] = v;
                saved = Some(Message::Assistant(a.clone()));
                break;
            }
        }
    }
    let saved = saved?;
    conv.updated = now_ms();
    write_conv(app, &conv).await.ok()?;
    Some(saved)
}

// ---------- events ----------

enum Notice {
    Now,
    Later(u64),
    Skip,
}

fn send_chat_event(app: &AppState, id: &str, deleted: bool) {
    let mut d = json!({ "id": id });
    if deleted {
        d["deleted"] = json!(true);
    }
    let _ = app.events.send(("chat".to_string(), d.to_string()));
}

/// A `chat` event, at most one per conversation every 500 ms (a late one follows).
fn notify(app: &AppState, id: &str, deleted: bool) {
    if deleted {
        app.chat.last_event.lock().unwrap().remove(id);
        send_chat_event(app, id, true);
        return;
    }
    let now = now_ms();
    let what = {
        let mut m = app.chat.last_event.lock().unwrap();
        let e = m.entry(id.to_string()).or_insert((0, false));
        if now - e.0 >= EVENT_GAP_MS {
            e.0 = now;
            Notice::Now
        } else if !e.1 {
            e.1 = true;
            Notice::Later((e.0 + EVENT_GAP_MS - now).max(0) as u64)
        } else {
            Notice::Skip
        }
    };
    match what {
        Notice::Now => send_chat_event(app, id, false),
        Notice::Skip => {}
        Notice::Later(ms) => {
            let app = app.clone();
            let id = id.to_string();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(ms)).await;
                {
                    let mut m = app.chat.last_event.lock().unwrap();
                    if let Some(e) = m.get_mut(&id) {
                        *e = (now_ms(), false);
                    }
                }
                send_chat_event(&app, &id, false);
            });
        }
    }
}

// ---------- startup ----------

/// Mark variants still `streaming` after a restart. True when something changed.
fn mark_interrupted(conv: &mut Conversation) -> bool {
    let mut changed = false;
    for m in conv.messages.iter_mut() {
        if let Message::Assistant(a) = m {
            for v in a.variants.iter_mut().filter(|v| v.status == "streaming") {
                v.status = "interrupted".into();
                v.error = Some(MSG_RESTART.into());
                v.gen = None;
                changed = true;
            }
        }
    }
    changed
}

fn load_one(path: &Path, id: &str) -> Result<(Conversation, usize), String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let conv: Conversation = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    if conv.id != id {
        return Err("文件名和对话编号不一致".into());
    }
    Ok((conv, bytes.len()))
}

/// Startup: read the index, mark interrupted gens, clean up files.
pub fn load(app: &AppState) {
    let dir = conv_dir(app);
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::create_dir_all(files_dir(app));
    let Ok(rd) = std::fs::read_dir(&dir) else { return };
    let mut count = 0usize;
    for e in rd.flatten() {
        let path = e.path();
        let Some(name) = path.file_name().and_then(|s| s.to_str()).map(str::to_string) else { continue };
        if name.contains(".tmp") {
            let _ = std::fs::remove_file(&path);
            continue;
        }
        let Some(id) = name.strip_suffix(".json") else { continue };
        match load_one(&path, id) {
            Ok((mut conv, mut len)) => {
                if mark_interrupted(&mut conv) {
                    if let Ok(data) = serde_json::to_vec(&conv) {
                        if write_atomic(&path, &data).is_ok() {
                            len = data.len();
                        }
                    }
                }
                index_put(app, &conv, len);
                count += 1;
            }
            Err(why) => {
                app.log("warn", format!("对话文件读不了，已跳过并留作 {name}.broken：{why}"));
                let _ = std::fs::rename(&path, dir.join(format!("{name}.broken")));
            }
        }
    }
    if count > 0 {
        app.log("info", format!("读到 {count} 个对话"));
    }
    if let Ok(h) = tokio::runtime::Handle::try_current() {
        let app = app.clone();
        h.spawn(async move { cleanup_files(&app).await });
    }
}

/// Delete picture files no conversation names (and their thumbnails).
async fn cleanup_files(app: &AppState) {
    let used: HashSet<String> = {
        let idx = app.chat.index.lock().unwrap();
        idx.values().flat_map(|e| e.files.iter().cloned()).collect()
    };
    let used_stems: HashSet<String> =
        used.iter().map(|f| f.split('.').next().unwrap_or("").to_string()).collect();
    if let Ok(mut rd) = tokio::fs::read_dir(files_dir(app)).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            let name = e.file_name().to_string_lossy().to_string();
            if valid_file_name(&name) && !used.contains(&name) {
                let _ = tokio::fs::remove_file(e.path()).await;
            }
        }
    }
    if let Ok(mut rd) = tokio::fs::read_dir(thumbs_dir(app)).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            let name = e.file_name().to_string_lossy().to_string();
            let stem: String = name.chars().take(32).collect();
            if !used_stems.contains(&stem) {
                let _ = tokio::fs::remove_file(e.path()).await;
            }
        }
    }
}

// ---------- inflight (shared with the API) ----------

fn inflight_key(account: &str, session: &str, plugin: &str) -> String {
    format!("{account}\n{session}\n{plugin}")
}

/// Open requests per deployment (chat pages + API); the guard decrements on drop.
pub struct InflightGuard {
    app: AppState,
    key: String,
}

impl Drop for InflightGuard {
    fn drop(&mut self) {
        let mut m = self.app.chat.inflight.lock().unwrap();
        let left = match m.get_mut(&self.key) {
            Some(n) => {
                *n = n.saturating_sub(1);
                *n
            }
            None => return,
        };
        if left == 0 {
            m.remove(&self.key);
        }
    }
}

pub fn inflight_begin(app: &AppState, account: &str, session: &str, plugin: &str) -> InflightGuard {
    let key = inflight_key(account, session, plugin);
    *app.chat.inflight.lock().unwrap().entry(key.clone()).or_insert(0) += 1;
    InflightGuard { app: app.clone(), key }
}

pub fn inflight_count(app: &AppState, account: &str, session: &str, plugin: &str) -> usize {
    app.chat.inflight.lock().unwrap().get(&inflight_key(account, session, plugin)).copied().unwrap_or(0)
}

// ---------- the SSE line parser, shared with openai.rs ----------

pub mod sse {
    use serde_json::{json, Map, Value};

    /// Splits a byte stream into SSE events: chunks may be cut anywhere, lines end in `\n` or
    /// `\r\n`, `:` lines are comments, several `data:` lines of one event are joined with `\n`.
    #[derive(Default)]
    pub struct Parser {
        buf: Vec<u8>,
        data: Vec<String>,
        /// The `event:` name of the event being read.
        event: String,
    }

    impl Parser {
        /// Feed a chunk; returns the `data` payloads of the events completed by it.
        pub fn feed(&mut self, chunk: &[u8]) -> Vec<String> {
            self.feed_events(chunk).into_iter().map(|(_, data)| data).collect()
        }

        /// Like `feed`, each payload with its event's name (empty when the event has none):
        /// Anthropic's and the Responses streams name their events.
        pub fn feed_events(&mut self, chunk: &[u8]) -> Vec<(String, String)> {
            self.buf.extend_from_slice(chunk);
            let mut out = Vec::new();
            while let Some(pos) = self.buf.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = self.buf.drain(..=pos).collect();
                let mut s = String::from_utf8_lossy(&line[..line.len() - 1]).into_owned();
                if s.ends_with('\r') {
                    s.pop();
                }
                self.line(&s, &mut out);
            }
            out
        }

        /// The stream ended: a last line without newline and an event without blank line count.
        pub fn finish(&mut self) -> Vec<String> {
            let mut out = Vec::new();
            if !self.buf.is_empty() {
                let rest = std::mem::take(&mut self.buf);
                let mut s = String::from_utf8_lossy(&rest).into_owned();
                if s.ends_with('\r') {
                    s.pop();
                }
                self.line(&s, &mut out);
            }
            self.line("", &mut out);
            out.into_iter().map(|(_, data)| data).collect()
        }

        fn line(&mut self, l: &str, out: &mut Vec<(String, String)>) {
            if l.is_empty() {
                // an event without data is not one; its name goes with it
                let event = std::mem::take(&mut self.event);
                if !self.data.is_empty() {
                    out.push((event, self.data.join("\n")));
                    self.data.clear();
                }
                return;
            }
            if l.starts_with(':') {
                return;
            }
            let (field, value) = match l.split_once(':') {
                Some((f, v)) => (f, v.strip_prefix(' ').unwrap_or(v)),
                None => (l, ""),
            };
            match field {
                "data" => self.data.push(value.to_string()),
                "event" => self.event = value.to_string(),
                _ => {}
            }
        }
    }

    /// What one `data:` payload of a chat completion stream says.
    #[derive(Default, Debug, Clone, PartialEq)]
    pub struct Chunk {
        pub done: bool,
        /// The `error` object (or string) of an error event.
        pub error: Option<Value>,
        pub content: String,
        pub reasoning: String,
        pub finish: Option<String>,
        /// `{prompt_tokens, completion_tokens}`, whichever were numbers.
        pub usage: Option<Value>,
        /// `{prompt, predicted}`: tokens per second, whichever were numbers.
        pub timings: Option<Value>,
    }

    fn pick(src: &Value, from: &[&str], to: &[&str]) -> Option<Value> {
        let mut m = Map::new();
        for (f, t) in from.iter().zip(to.iter()) {
            if let Some(n) = src.get(*f).filter(|n| n.is_number()) {
                m.insert((*t).to_string(), n.clone());
            }
        }
        if m.is_empty() {
            None
        } else {
            Some(Value::Object(m))
        }
    }

    pub fn parse_payload(payload: &str) -> Chunk {
        let p = payload.trim();
        let mut c = Chunk::default();
        if p == "[DONE]" {
            c.done = true;
            return c;
        }
        let Ok(v) = serde_json::from_str::<Value>(p) else { return c };
        if let Some(e) = v.get("error").filter(|e| !e.is_null()) {
            c.error = Some(e.clone());
            return c;
        }
        if let Some(ch) = v.get("choices").and_then(|c| c.get(0)) {
            if let Some(d) = ch.get("delta") {
                c.content = d.get("content").and_then(Value::as_str).unwrap_or("").to_string();
                c.reasoning = d.get("reasoning_content").and_then(Value::as_str).unwrap_or("").to_string();
            }
            c.finish = ch.get("finish_reason").and_then(Value::as_str).map(str::to_string);
        }
        if let Some(u) = v.get("usage") {
            c.usage = pick(u, &["prompt_tokens", "completion_tokens"], &["prompt_tokens", "completion_tokens"]);
        }
        if let Some(t) = v.get("timings") {
            c.timings = pick(t, &["prompt_per_second", "predicted_per_second"], &["prompt", "predicted"]);
        }
        c
    }

    /// The text of an error object: its message, else its JSON text.
    pub fn error_message(err: &Value) -> String {
        if let Some(m) = err.get("message").and_then(Value::as_str) {
            return m.to_string();
        }
        match err {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        }
    }

    /// The text shown for an error: the context overflow in Chinese, else the message.
    pub fn error_text(err: &Value) -> String {
        let msg = error_message(err);
        let ty = err.get("type").and_then(Value::as_str).unwrap_or("");
        let lower = msg.to_lowercase();
        if ty == "exceed_context_size_error" || lower.contains("context size") {
            let n_prompt = err.get("n_prompt_tokens").and_then(Value::as_u64);
            let n_ctx = err.get("n_ctx").and_then(Value::as_u64);
            return match (n_prompt, n_ctx) {
                (Some(p), Some(c)) => {
                    format!("对话超出了模型的上下文长度（这次要 {p}，模型最多 {c}）：删掉前面的一些消息，或者新开一个对话")
                }
                _ => "对话超出了模型的上下文长度：删掉前面的一些消息，或者新开一个对话".to_string(),
            };
        }
        msg
    }

    /// The text of a non-2xx answer's body.
    pub fn error_from_body(status: u16, body: &str) -> String {
        if let Ok(v) = serde_json::from_str::<Value>(body) {
            if let Some(e) = v.get("error").filter(|e| !e.is_null()) {
                return error_text(e);
            }
        }
        let t = body.trim();
        if t.is_empty() {
            format!("机器返回了 HTTP {status}")
        } else {
            let cut: String = t.chars().take(200).collect();
            format!("机器返回了 HTTP {status}：{cut}")
        }
    }

    /// One `delta` JSON for a browser (used by tests and openai.rs).
    pub fn delta_json(gen: &str, c: &str, r: &str) -> Value {
        let mut d = json!({ "gen": gen });
        if !c.is_empty() {
            d["c"] = json!(c);
        }
        if !r.is_empty() {
            d["r"] = json!(r);
        }
        d
    }
}

// ---------- caps and model id ----------

#[derive(Serialize, Clone, Debug)]
pub struct Caps {
    pub ok: bool,
    pub model: String,
    pub n_ctx: Option<u64>,
    pub vision: Option<bool>,
    pub thinking: String,
    pub levels: Vec<String>,
    pub plugin: String,
    pub machine: String,
}

/// `api:` of a plugin, owned.
struct ApiInfo {
    kind: String,
    path: String,
    caps: String,
    model_setting: Option<String>,
    vision: bool,
    image_max_px: u32,
}

fn api_info(app: &AppState, plugin: &str) -> Option<ApiInfo> {
    let p = plugins::get(app, plugin)?;
    let a = plugins::api_of(&p)?;
    Some(ApiInfo {
        kind: a.kind.clone(),
        path: a.path().trim_end_matches('/').to_string(),
        caps: a.caps().to_string(),
        model_setting: a.model_setting.clone(),
        vision: a.vision(),
        image_max_px: a.image_max_px().clamp(256, 4096),
    })
}

fn inst_key(inst: &ReadyInstance) -> String {
    inflight_key(&inst.account, &inst.session, &inst.plugin)
}

/// A GET to the deployment's service, answered as JSON (10 s for head and body).
async fn service_get_json(app: &AppState, inst: &ReadyInstance, path: &str) -> Option<Value> {
    let acct = app.acct(&inst.account)?;
    let resp = agent::service_request(
        &acct,
        &inst.session,
        &inst.plugin,
        Method::GET,
        path,
        Vec::new(),
        Bytes::new(),
        Duration::from_secs(10),
    )
    .await
    .ok()?;
    if !(200..300).contains(&resp.status) {
        return None;
    }
    let mut body = resp.body;
    let mut buf: Vec<u8> = Vec::new();
    let read = async {
        while let Some(Ok(b)) = body.next().await {
            buf.extend_from_slice(&b);
            if buf.len() > (1 << 20) {
                break;
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(10), read).await.ok()?;
    serde_json::from_slice(&buf).ok()
}

/// The caps as a pure function of `/props`.
pub fn caps_from_props(
    props: Option<&Value>,
    llamacpp: bool,
    api_vision: bool,
    model: &str,
    plugin: &str,
    machine: &str,
) -> Caps {
    let mut caps = Caps {
        ok: true,
        model: model.to_string(),
        n_ctx: None,
        vision: if llamacpp { None } else { Some(api_vision) },
        thinking: "switch".into(),
        levels: Vec::new(),
        plugin: plugin.to_string(),
        machine: machine.to_string(),
    };
    let Some(p) = props.filter(|_| llamacpp) else { return caps };
    caps.n_ctx = p
        .pointer("/default_generation_settings/n_ctx")
        .and_then(Value::as_u64)
        .or_else(|| p.get("n_ctx").and_then(Value::as_u64));
    caps.vision = p.pointer("/modalities/vision").and_then(Value::as_bool);
    if let Some(arr) = p.get("reasoning_effort_levels").and_then(Value::as_array) {
        caps.levels = arr.iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
        caps.thinking = if caps.levels.is_empty() {
            "none".into()
        } else if caps.levels.len() > 2 {
            "levels".into()
        } else {
            "switch".into()
        };
    }
    caps
}

pub async fn caps(app: &AppState, inst: &ReadyInstance) -> Caps {
    let key = inst_key(inst);
    let hit = {
        let m = app.chat.caps_cache.lock().unwrap();
        m.get(&key).filter(|(n, _)| *n == inst.nonce).map(|(_, c)| c.clone())
    };
    if let Some(c) = hit {
        return c;
    }
    let info = api_info(app, &inst.plugin);
    let (llamacpp, vision) = info.as_ref().map(|i| (i.caps == "llamacpp", i.vision)).unwrap_or((false, false));
    let model = model_id(app, inst).await;
    let props = if llamacpp { service_get_json(app, inst, "/props").await } else { None };
    let machine = format!("{}/{}", inst.account, inst.session);
    let c = caps_from_props(props.as_ref(), llamacpp, vision, &model, &inst.plugin, &machine);
    if props.is_some() || !llamacpp {
        app.chat.caps_cache.lock().unwrap().insert(key, (inst.nonce.clone(), c.clone()));
    }
    c
}

/// The setting's deployed value, else the service's own id, else the plugin id.
pub fn pick_model_id(setting: Option<&str>, listed: Option<&str>, plugin: &str) -> String {
    let non_empty = |s: Option<&str>| s.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    non_empty(setting).or_else(|| non_empty(listed)).unwrap_or_else(|| plugin.to_string())
}

pub async fn model_id(app: &AppState, inst: &ReadyInstance) -> String {
    let key = inst_key(inst);
    let hit = {
        let m = app.chat.model_cache.lock().unwrap();
        m.get(&key).filter(|(n, _)| *n == inst.nonce).map(|(_, id)| id.clone())
    };
    if let Some(id) = hit {
        return id;
    }
    let info = api_info(app, &inst.plugin);
    let setting: Option<String> = info
        .as_ref()
        .and_then(|i| i.model_setting.as_ref())
        .and_then(|k| inst.settings.get(k))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let mut listed: Option<String> = None;
    if setting.is_none() {
        let path = format!("{}/models", info.as_ref().map(|i| i.path.as_str()).unwrap_or("/v1"));
        listed = service_get_json(app, inst, &path)
            .await
            .and_then(|v| v.pointer("/data/0/id").and_then(Value::as_str).map(str::to_string));
    }
    let id = pick_model_id(setting.as_deref(), listed.as_deref(), &inst.plugin);
    if setting.is_some() || listed.is_some() {
        app.chat.model_cache.lock().unwrap().insert(key, (inst.nonce.clone(), id.clone()));
    }
    id
}

// ---------- building the request ----------

/// A message of the request before it becomes JSON.
#[derive(Clone, Debug, PartialEq)]
pub struct ChatMsg {
    pub role: &'static str,
    pub text: String,
    /// data URLs
    pub images: Vec<String>,
}

impl ChatMsg {
    pub fn to_value(&self) -> Value {
        if self.images.is_empty() {
            return json!({ "role": self.role, "content": self.text });
        }
        let mut parts: Vec<Value> = Vec::new();
        if !self.text.is_empty() {
            parts.push(json!({ "type": "text", "text": self.text }));
        }
        for u in &self.images {
            parts.push(json!({ "type": "image_url", "image_url": { "url": u } }));
        }
        json!({ "role": self.role, "content": parts })
    }
}

/// A `<think>…</think>` block at the start of an answer is cut off.
pub fn strip_think(content: &str) -> String {
    let t = content.trim_start();
    match t.strip_prefix("<think>") {
        Some(rest) => match rest.find("</think>") {
            Some(i) => rest[i + "</think>".len()..].trim_start().to_string(),
            None => String::new(),
        },
        None => content.to_string(),
    }
}

fn push_merged(out: &mut Vec<ChatMsg>, m: ChatMsg) {
    if let Some(last) = out.last_mut() {
        if last.role == m.role {
            if !m.text.is_empty() {
                if !last.text.is_empty() {
                    last.text.push_str("\n\n");
                }
                last.text.push_str(&m.text);
            }
            last.images.extend(m.images);
            return;
        }
    }
    out.push(m);
}

fn user_chat_msg(u: &UserMsg, urls: &HashMap<String, String>) -> ChatMsg {
    let mut images = Vec::new();
    let mut notes = Vec::new();
    for img in &u.images {
        match urls.get(&img.file) {
            Some(url) => images.push(url.clone()),
            None => notes.push(format!("[图片：{}]", img.name)),
        }
    }
    let mut text = u.text.clone();
    if !notes.is_empty() {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(&notes.join(" "));
    }
    ChatMsg { role: "user", text, images }
}

/// The messages of the request after the system prompt: the active answers, no thinking,
/// same-role neighbours merged. A picture without a URL becomes `[图片：name]`.
pub fn collect_history(messages: &[Message], urls: &HashMap<String, String>) -> Vec<ChatMsg> {
    let mut out: Vec<ChatMsg> = Vec::new();
    for m in messages {
        let cm = match m {
            Message::User(u) => user_chat_msg(u, urls),
            Message::Assistant(a) => {
                let Some(v) = a.variants.get(a.active) else { continue };
                if v.status == "error" {
                    continue;
                }
                let text = strip_think(&v.content);
                if text.trim().is_empty() {
                    continue;
                }
                ChatMsg { role: "assistant", text, images: Vec::new() }
            }
        };
        push_merged(&mut out, cm);
    }
    out
}

/// The newest `n` pictures of the user messages: (file, width, height), without repeats.
pub fn newest_image_files(messages: &[Message], n: usize) -> Vec<(String, u32, u32)> {
    let mut out: Vec<(String, u32, u32)> = Vec::new();
    let mut taken = 0usize;
    'outer: for m in messages.iter().rev() {
        if let Message::User(u) = m {
            for img in u.images.iter().rev() {
                if taken >= n {
                    break 'outer;
                }
                taken += 1;
                if !out.iter().any(|(f, _, _)| *f == img.file) {
                    out.push((img.file.clone(), img.w, img.h));
                }
            }
        }
    }
    out
}

/// The request fields besides the messages: thinking first, then the page's `options`
/// (objects of `chat_template_kwargs` merged key by key, the options last).
pub fn request_fields(thinking: &Value, levels: &[String], options: &Map<String, Value>) -> Map<String, Value> {
    let mut f = Map::new();
    match thinking {
        Value::Bool(false) => {
            f.insert("reasoning_effort".into(), json!("none"));
            f.insert("chat_template_kwargs".into(), json!({ "enable_thinking": false }));
        }
        Value::String(l) if levels.iter().any(|x| x == l) => {
            f.insert("reasoning_effort".into(), json!(l));
        }
        _ => {}
    }
    for (k, v) in options {
        if k == "chat_template_kwargs" {
            if let (Some(Value::Object(old)), Value::Object(new)) = (f.get_mut(k), v) {
                for (a, b) in new {
                    old.insert(a.clone(), b.clone());
                }
                continue;
            }
        }
        f.insert(k.clone(), v.clone());
    }
    f
}

/// The whole request body.
pub fn build_request(model: &str, system: &str, history: &[ChatMsg], fields: &Map<String, Value>) -> Value {
    let mut msgs: Vec<Value> = Vec::new();
    if !system.trim().is_empty() {
        msgs.push(json!({ "role": "system", "content": system }));
    }
    msgs.extend(history.iter().map(ChatMsg::to_value));
    let mut body = Map::new();
    body.insert("model".into(), json!(model));
    body.insert("messages".into(), Value::Array(msgs));
    body.insert("stream".into(), json!(true));
    body.insert("stream_options".into(), json!({ "include_usage": true }));
    for (k, v) in fields {
        body.insert(k.clone(), v.clone());
    }
    Value::Object(body)
}

fn check_options(v: &Value) -> Result<Map<String, Value>, ApiErr> {
    match v {
        Value::Null => Ok(Map::new()),
        Value::Object(m) => {
            if v.to_string().len() > MAX_OPTIONS_BYTES {
                return Err(bad("参数太大了：最多 16 KB"));
            }
            if ["model", "messages", "stream", "stream_options"].iter().any(|k| m.contains_key(*k)) {
                return Err(bad("参数里不能有 model、messages、stream"));
            }
            Ok(m.clone())
        }
        _ => Err(bad("参数要是一个对象")),
    }
}

// ---------- pictures ----------

fn sniff_ext(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("png")
    } else if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if b.len() >= 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("webp")
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        Some("gif")
    } else {
        None
    }
}

fn mime_of(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "application/octet-stream",
    }
}

fn image_dims(bytes: &[u8], ext: &str) -> (u32, u32) {
    if ext == "gif" {
        if bytes.len() >= 10 {
            let w = u16::from_le_bytes([bytes[6], bytes[7]]);
            let h = u16::from_le_bytes([bytes[8], bytes[9]]);
            return (u32::from(w), u32::from(h));
        }
        return (0, 0);
    }
    image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()
        .and_then(|r| r.into_dimensions().ok())
        .unwrap_or((0, 0))
}

/// Copy a 素材库 picture into `data/chat/files/<sha32>.<ext>` (hard link when possible).
fn store_image_sync(data_dir: &Path, lib: &str) -> Result<Image, ApiErr> {
    let loc = library::resolve_path(data_dir, lib).map_err(bad)?;
    let meta = std::fs::metadata(&loc.abs).map_err(|_| bad(format!("素材库里没有这张图片：{lib}")))?;
    if !meta.is_file() {
        return Err(bad(format!("素材库里没有这张图片：{lib}")));
    }
    if meta.len() > MAX_IMAGE_BYTES {
        return Err(err(StatusCode::PAYLOAD_TOO_LARGE, "图片太大了：最大 20 MB"));
    }
    let bytes = std::fs::read(&loc.abs).map_err(internal)?;
    let ext = sniff_ext(&bytes).ok_or_else(|| bad(MSG_IMAGE_TYPE))?;
    let hash: String = format!("{:x}", Sha256::digest(&bytes)).chars().take(32).collect();
    let file = format!("{hash}.{ext}");
    let dir = data_dir.join("chat").join("files");
    std::fs::create_dir_all(&dir).map_err(internal)?;
    let dst = dir.join(&file);
    if !dst.exists() && std::fs::hard_link(&loc.abs, &dst).is_err() {
        write_atomic(&dst, &bytes).map_err(internal)?;
    }
    let (w, h) = image_dims(&bytes, ext);
    let name = lib.rsplit('/').next().unwrap_or(lib).to_string();
    Ok(Image { file, name, lib: Some(lib.to_string()), w, h, size: bytes.len() as u64 })
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct ImgIn {
    lib: Option<String>,
    file: Option<String>,
}

/// Turn the request's pictures into stored ones: from the 素材库, or ones the conversation has.
async fn resolve_images(app: &AppState, ins: &[ImgIn], existing: &[Image]) -> Result<Vec<Image>, ApiErr> {
    if ins.len() > MAX_IMAGES {
        return Err(bad(format!("一条消息最多 {MAX_IMAGES} 张图片")));
    }
    let mut out = Vec::new();
    for i in ins {
        if let Some(lib) = &i.lib {
            let dd = app.data_dir.clone();
            let lib = lib.clone();
            let img = tokio::task::spawn_blocking(move || store_image_sync(&dd, &lib)).await.map_err(internal)??;
            out.push(img);
        } else if let Some(f) = &i.file {
            let img = existing.iter().find(|e| e.file == *f).ok_or_else(|| bad("找不到这张图片"))?;
            out.push(img.clone());
        } else {
            return Err(bad("图片要写明 lib 或 file"));
        }
    }
    Ok(out)
}

/// One picture as a data URL, at most `max_px` on the long side.
fn data_url_sync(dir: &Path, file: &str, w: u32, h: u32, max_px: u32) -> Option<String> {
    use base64::Engine;
    let path = dir.join(file);
    let ext = file.rsplit('.').next().unwrap_or("");
    let enc = |b: &[u8], mime: &str| format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(b));
    let as_is = matches!(ext, "png" | "jpg") && w > 0 && w.max(h) <= max_px;
    if as_is {
        return std::fs::read(&path).ok().map(|b| enc(&b, mime_of(ext)));
    }
    match library::make_thumb(&path, max_px, 90) {
        Ok(b) => Some(enc(&b, "image/jpeg")),
        Err(_) if ext == "gif" => std::fs::read(&path).ok().map(|b| enc(&b, "image/gif")),
        Err(_) => None,
    }
}

async fn prepare_urls(app: &AppState, files: Vec<(String, u32, u32)>, max_px: u32) -> HashMap<String, String> {
    if files.is_empty() {
        return HashMap::new();
    }
    let dir = files_dir(app);
    tokio::task::spawn_blocking(move || {
        let mut m = HashMap::new();
        for (f, w, h) in files {
            if let Some(u) = data_url_sync(&dir, &f, w, h, max_px) {
                m.insert(f, u);
            }
        }
        m
    })
    .await
    .unwrap_or_default()
}

// ---------- starting a generation: the conversation side ----------

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Mode {
    Send,
    Regenerate,
    Edit,
}

/// The automatic title.
pub fn auto_title(text: &str) -> String {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    if line.is_empty() {
        "新对话".to_string()
    } else {
        line.chars().take(30).collect()
    }
}

fn new_id(prefix: &str, len: usize) -> String {
    format!("{prefix}{}", crate::auth::random_token(len))
}

struct Started {
    /// Index of the assistant message in `messages`.
    pos: usize,
    variant: usize,
    user: Option<UserMsg>,
}

/// Change the conversation for a new generation: add the messages, or the variant, or edit and
/// cut. Messages after the changed one are deleted.
fn apply_start(
    conv: &mut Conversation,
    mode: Mode,
    msg_id: Option<&str>,
    text: String,
    images: Vec<Image>,
    base: Variant,
    now: i64,
) -> Result<Started, ApiErr> {
    let find = |conv: &Conversation, id: Option<&str>| -> Result<usize, ApiErr> {
        let id = id.ok_or_else(|| bad("缺少 message"))?;
        conv.messages.iter().position(|m| m.id() == id).ok_or_else(|| not_found("找不到这条消息"))
    };
    match mode {
        Mode::Send => {
            if conv.messages.len() + 2 > MAX_MESSAGES {
                return Err(bad(MSG_TOO_LONG));
            }
            let user = UserMsg { id: new_id("m_", 10), at: now, text, images, edited: None };
            conv.messages.push(Message::User(user.clone()));
            let a = AsstMsg { id: new_id("m_", 10), at: now, active: 0, variants: vec![base] };
            conv.messages.push(Message::Assistant(a));
            Ok(Started { pos: conv.messages.len() - 1, variant: 0, user: Some(user) })
        }
        Mode::Regenerate => {
            let pos = find(conv, msg_id)?;
            conv.messages.truncate(pos + 1);
            let Some(Message::Assistant(a)) = conv.messages.get_mut(pos) else {
                return Err(bad("只能重新生成回答"));
            };
            while a.variants.len() >= MAX_VARIANTS {
                a.variants.remove(0);
            }
            a.variants.push(base);
            a.active = a.variants.len() - 1;
            Ok(Started { pos, variant: a.active, user: None })
        }
        Mode::Edit => {
            let pos = find(conv, msg_id)?;
            conv.messages.truncate(pos + 1);
            let user = match conv.messages.get_mut(pos) {
                Some(Message::User(u)) => {
                    u.text = text;
                    u.images = images;
                    u.edited = Some(now);
                    u.clone()
                }
                _ => return Err(bad("只能修改自己发的消息")),
            };
            if conv.messages.len() + 1 > MAX_MESSAGES {
                return Err(bad(MSG_TOO_LONG));
            }
            let a = AsstMsg { id: new_id("m_", 10), at: now, active: 0, variants: vec![base] };
            conv.messages.push(Message::Assistant(a));
            Ok(Started { pos: conv.messages.len() - 1, variant: 0, user: Some(user) })
        }
    }
}

// ---------- starting a generation: the request side ----------

#[derive(Deserialize, Default)]
#[serde(default)]
struct GenReq {
    conversation: Option<String>,
    message: Option<String>,
    plugin: String,
    machine: String,
    text: Option<String>,
    images: Vec<ImgIn>,
    options: Value,
    thinking: Value,
    system: Option<String>,
    params: Value,
}

/// Holds the "one gen per conversation, eight in all" place until dropped.
struct RunClaim {
    app: AppState,
    conv: String,
    gen: String,
}

impl Drop for RunClaim {
    fn drop(&mut self) {
        let mut m = self.app.chat.running.lock().unwrap();
        if m.get(&self.conv) == Some(&self.gen) {
            m.remove(&self.conv);
        }
    }
}

fn claim_run(app: &AppState, conv: &str) -> Result<RunClaim, ApiErr> {
    let gen = new_id("g_", 12);
    let mut m = app.chat.running.lock().unwrap();
    if m.contains_key(conv) {
        return Err(conflict(MSG_BUSY));
    }
    if m.len() >= MAX_RUNNING {
        return Err(conflict("同时进行的回答太多了"));
    }
    m.insert(conv.to_string(), gen.clone());
    Ok(RunClaim { app: app.clone(), conv: conv.to_string(), gen })
}

fn find_instance(app: &AppState, plugin: &str, machine: &str) -> Result<ReadyInstance, ApiErr> {
    let list = agent::ready_instances(app, Some(plugin));
    let split = machine.split_once('/');
    for i in list {
        let ok = match split {
            Some((a, s)) => i.account == a && i.session == s,
            None => machine.is_empty(),
        };
        if ok {
            return Ok(i);
        }
    }
    if let Some((a, s)) = split {
        if let Some(acct) = app.acct(a) {
            return Err(conflict(agent::not_ready_text(&acct, s, plugin)));
        }
    }
    Err(conflict("没有机器在运行这个插件：先在「插件」页部署它"))
}

fn chat_api(app: &AppState, plugin: &str) -> Result<ApiInfo, ApiErr> {
    if plugins::get(app, plugin).is_none() {
        return Err(not_found("没有这个插件"));
    }
    match api_info(app, plugin) {
        Some(i) if i.kind == "openai-chat" => Ok(i),
        _ => Err(bad("这个插件不能用来对话")),
    }
}

fn check_input(text: &str, images: usize) -> Result<(), ApiErr> {
    if text.chars().count() > MAX_TEXT_CHARS {
        return Err(bad("消息太长了：最多 100000 个字"));
    }
    if images > MAX_IMAGES {
        return Err(bad(format!("一条消息最多 {MAX_IMAGES} 张图片")));
    }
    if text.trim().is_empty() && images == 0 {
        return Err(bad(MSG_EMPTY));
    }
    Ok(())
}

/// Everything `prepare` needs.
struct Ctx<'a> {
    app: &'a AppState,
    mode: Mode,
    req: &'a GenReq,
    conv_id: String,
    is_new: bool,
    info: ApiInfo,
    inst: &'a ReadyInstance,
    caps: Caps,
    model: String,
    gen_id: String,
    opts: Map<String, Value>,
    text: String,
}

struct Prepared {
    body: Vec<u8>,
    user: Option<Value>,
    message: Value,
    msg_id: String,
    variant: usize,
    base: Variant,
}

fn new_conversation(cx: &Ctx<'_>) -> Result<Conversation, ApiErr> {
    let system = cx.req.system.clone().unwrap_or_default();
    if system.chars().count() > MAX_SYSTEM_CHARS {
        return Err(bad("系统提示词太长了：最多 20000 个字"));
    }
    let now = now_ms();
    Ok(Conversation {
        v: 1,
        id: cx.conv_id.clone(),
        title: auto_title(&cx.text),
        created: now,
        updated: now,
        plugin: cx.req.plugin.clone(),
        system,
        params: if cx.req.params.is_object() { cx.req.params.clone() } else { json!({}) },
        thinking: if cx.req.thinking.is_null() { json!(true) } else { cx.req.thinking.clone() },
        messages: Vec::new(),
    })
}

/// Under the conversation's lock: change it, build the request, write it.
async fn prepare(cx: &Ctx<'_>) -> Result<Prepared, ApiErr> {
    let lock = lock_of(cx.app, &cx.conv_id);
    let _g = lock.lock().await;
    let mut conv = if cx.is_new {
        new_conversation(cx)?
    } else {
        let too_big = {
            let idx = cx.app.chat.index.lock().unwrap();
            idx.get(&cx.conv_id).map(|e| e.bytes > MAX_CONV_BYTES).unwrap_or(false)
        };
        if too_big {
            return Err(bad(MSG_TOO_LONG));
        }
        read_conv(cx.app, &cx.conv_id).await?
    };
    conv.plugin = cx.req.plugin.clone();
    let thinking = if cx.req.thinking.is_null() { conv.thinking.clone() } else { cx.req.thinking.clone() };
    let fields = request_fields(&thinking, &cx.caps.levels, &cx.opts);
    let images = if cx.mode == Mode::Regenerate {
        Vec::new()
    } else {
        resolve_images(cx.app, &cx.req.images, &all_images(&conv)).await?
    };
    let now = now_ms();
    let base = Variant {
        status: "streaming".into(),
        gen: Some(cx.gen_id.clone()),
        plugin: cx.req.plugin.clone(),
        model: cx.model.clone(),
        machine: format!("{}/{}", cx.inst.account, cx.inst.session),
        started: now,
        options: Value::Object(fields.clone()),
        thinking: thinking.clone(),
        ..Default::default()
    };
    let st = apply_start(&mut conv, cx.mode, cx.req.message.as_deref(), cx.text.clone(), images, base.clone(), now)?;
    let history: Vec<Message> = conv.messages[..st.pos].to_vec();
    let urls = if cx.caps.vision == Some(false) {
        HashMap::new()
    } else {
        prepare_urls(cx.app, newest_image_files(&history, SENT_IMAGES), cx.info.image_max_px).await
    };
    let body = build_request(&cx.model, &conv.system, &collect_history(&history, &urls), &fields);
    let body = serde_json::to_vec(&body).map_err(internal)?;
    conv.updated = now;
    write_conv(cx.app, &conv).await?;
    let message = serde_json::to_value(&conv.messages[st.pos]).map_err(internal)?;
    let msg_id = conv.messages[st.pos].id().to_string();
    let user = st.user.map(|u| serde_json::to_value(Message::User(u)).unwrap_or(Value::Null));
    Ok(Prepared { body, user, message, msg_id, variant: st.variant, base })
}

type EvStream = BoxStream<'static, Result<Event, Infallible>>;

fn to_event(ev: Ev) -> Result<Event, Infallible> {
    Ok(Event::default().event(ev.0).data(ev.1))
}

/// The browser's stream: the given first events, then the gen's, up to its `done` or `error`.
fn make_stream(gen: Arc<Gen>, first: Vec<Ev>, rx: Option<broadcast::Receiver<Ev>>) -> EvStream {
    let head = futures_util::stream::iter(first.into_iter().map(to_event));
    let tail: EvStream = match rx {
        None => futures_util::stream::empty::<Result<Event, Infallible>>().boxed(),
        Some(rx) => futures_util::stream::unfold((rx, gen, false), |(mut rx, gen, done)| async move {
            if done {
                return None;
            }
            let ev = match rx.recv().await {
                Ok(ev) => ev,
                Err(broadcast::error::RecvError::Lagged(_)) => gen.sync_event(),
                Err(broadcast::error::RecvError::Closed) => return None,
            };
            let fin = ev.0 == "done" || ev.0 == "error";
            Some((to_event(ev), (rx, gen, fin)))
        })
        .boxed(),
    };
    head.chain(tail).boxed()
}

fn sse_response(stream: EvStream) -> Response {
    let sse = Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)).text("keep-alive"));
    ([(HeaderName::from_static("x-accel-buffering"), HeaderValue::from_static("no"))], sse).into_response()
}

fn pick_conv_id(mode: Mode, req: &GenReq) -> Result<(String, bool), ApiErr> {
    match (&req.conversation, mode) {
        (Some(id), _) if valid_conv_id(id) => Ok((id.clone(), false)),
        (Some(_), _) => Err(not_found("找不到这个对话")),
        (None, Mode::Send) => Ok((new_id("c_", 12), true)),
        (None, _) => Err(bad("缺少对话")),
    }
}

/// `send`, `regenerate` and `edit`: store, start the gen's task, answer with its stream.
async fn begin(app: AppState, mode: Mode, req: GenReq) -> Result<Response, ApiErr> {
    let opts = check_options(&req.options)?;
    let text = req.text.clone().unwrap_or_default();
    if mode != Mode::Regenerate {
        check_input(&text, req.images.len())?;
    }
    let info = chat_api(&app, &req.plugin)?;
    let (conv_id, is_new) = pick_conv_id(mode, &req)?;
    let claim = claim_run(&app, &conv_id)?;
    let inst = find_instance(&app, &req.plugin, &req.machine)?;
    let caps = caps(&app, &inst).await;
    if mode != Mode::Regenerate && !req.images.is_empty() && caps.vision == Some(false) {
        return Err(bad(MSG_NO_VISION));
    }
    let model = model_id(&app, &inst).await;
    let path = format!("{}/chat/completions", info.path);
    let cx = Ctx {
        app: &app,
        mode,
        req: &req,
        conv_id: conv_id.clone(),
        is_new,
        info,
        inst: &inst,
        caps,
        model,
        gen_id: claim.gen.clone(),
        opts,
        text,
    };
    let prep = prepare(&cx).await?;
    let gen = Gen::new(&claim.gen, &conv_id, &prep.msg_id);
    app.chat.gens.lock().unwrap().insert(claim.gen.clone(), gen.clone());
    let rx = gen.tx.subscribe();
    let summary = summary_of(&app, &conv_id);
    let start = json!({
        "conversation": summary, "user": prep.user, "message": prep.message,
        "variant": prep.variant, "gen": claim.gen,
    });
    let target = GenTarget {
        app: app.clone(),
        gen: gen.clone(),
        account: inst.account.clone(),
        session: inst.session.clone(),
        plugin: inst.plugin.clone(),
        path,
        conv_id: conv_id.clone(),
        msg_id: prep.msg_id.clone(),
        idx: prep.variant,
        base: prep.base,
    };
    notify(&app, &conv_id, false);
    tokio::spawn(run_gen(target, Bytes::from(prep.body), claim));
    Ok(sse_response(make_stream(gen, vec![("start".to_string(), start.to_string())], Some(rx))))
}

// ---------- the generation task ----------

struct GenTarget {
    app: AppState,
    gen: Arc<Gen>,
    account: String,
    session: String,
    plugin: String,
    path: String,
    conv_id: String,
    msg_id: String,
    idx: usize,
    base: Variant,
}

/// What has arrived so far.
#[derive(Default, Debug)]
pub struct Acc {
    pub content: String,
    pub reasoning: String,
    chars: usize,
    pub finish: Option<String>,
    pub usage: Option<Value>,
    pub speed: Option<Value>,
    pub first_token_ms: Option<i64>,
    reasoning_start: Option<i64>,
    pub reasoning_ms: Option<i64>,
}

impl Acc {
    /// Take one parsed chunk; returns the new (content, reasoning) text.
    pub fn apply(&mut self, ck: &sse::Chunk, elapsed_ms: i64) -> (String, String) {
        if !ck.reasoning.is_empty() {
            self.first_token_ms.get_or_insert(elapsed_ms);
            self.reasoning_start.get_or_insert(elapsed_ms);
            self.reasoning.push_str(&ck.reasoning);
            self.chars += ck.reasoning.chars().count();
        }
        if !ck.content.is_empty() {
            self.first_token_ms.get_or_insert(elapsed_ms);
            if let (Some(s), None) = (self.reasoning_start, self.reasoning_ms) {
                self.reasoning_ms = Some(elapsed_ms - s);
            }
            self.content.push_str(&ck.content);
            self.chars += ck.content.chars().count();
        }
        if ck.finish.is_some() {
            self.finish = ck.finish.clone();
        }
        if ck.usage.is_some() {
            self.usage = ck.usage.clone();
        }
        if let Some(Value::Object(t)) = &ck.timings {
            let mut m = match self.speed.take() {
                Some(Value::Object(m)) => m,
                _ => Map::new(),
            };
            for (k, v) in t {
                m.insert(k.clone(), v.clone());
            }
            self.speed = Some(Value::Object(m));
        }
        (ck.content.clone(), ck.reasoning.clone())
    }

    /// The end: thinking that never gave way to content ends now.
    pub fn close(&mut self, elapsed_ms: i64) {
        if let (Some(s), None) = (self.reasoning_start, self.reasoning_ms) {
            self.reasoning_ms = Some(elapsed_ms - s);
        }
    }

    fn too_long(&self) -> bool {
        self.chars > MAX_ANSWER_CHARS
    }
}

fn variant_from(base: &Variant, acc: &Acc, status: &str, error: Option<String>, ended: Option<i64>) -> Variant {
    let mut v = base.clone();
    v.content = acc.content.clone();
    v.reasoning = acc.reasoning.clone();
    v.status = status.to_string();
    v.gen = if status == "streaming" { base.gen.clone() } else { None };
    v.ended = ended;
    v.first_token_ms = acc.first_token_ms;
    v.reasoning_ms = acc.reasoning_ms;
    v.finish = acc.finish.clone();
    v.usage = acc.usage.clone();
    v.speed = acc.speed.clone();
    v.error = error;
    v
}

enum End {
    Done,
    Stopped,
    Truncated,
    Failed(String),
}

/// One payload of the stream: add its text to the gen. Some(end) when the stream is over.
fn handle_payload(t: &GenTarget, acc: &mut Acc, started: Instant, payload: &str) -> Option<End> {
    let ck = sse::parse_payload(payload);
    if let Some(e) = &ck.error {
        return Some(End::Failed(sse::error_text(e)));
    }
    let elapsed = started.elapsed().as_millis() as i64;
    let (c, r) = acc.apply(&ck, elapsed);
    t.gen.push(&c, &r);
    if ck.done {
        return Some(End::Done);
    }
    if acc.too_long() {
        acc.finish = Some("length".into());
        return Some(End::Truncated);
    }
    None
}

async fn save_progress(t: &GenTarget, acc: &Acc) {
    let v = variant_from(&t.base, acc, "streaming", None, None);
    save_variant(&t.app, &t.conv_id, &t.msg_id, t.idx, v).await;
}

async fn read_error_body(resp: ServiceResponse) -> String {
    let status = resp.status;
    let mut body = resp.body;
    let mut buf: Vec<u8> = Vec::new();
    let read = async {
        while let Some(Ok(b)) = body.next().await {
            buf.extend_from_slice(&b);
            if buf.len() > (1 << 20) {
                break;
            }
        }
    };
    let _ = tokio::time::timeout(Duration::from_secs(30), read).await;
    sse::error_from_body(status, &String::from_utf8_lossy(&buf))
}

async fn read_body(t: &GenTarget, mut body: BodyStream, acc: &mut Acc, started: Instant) -> End {
    let mut parser = sse::Parser::default();
    let mut last_save = Instant::now();
    loop {
        let item = tokio::select! {
            _ = t.gen.cancel.notified() => return End::Stopped,
            item = body.next() => item,
        };
        let Some(item) = item else {
            for p in parser.finish() {
                if let Some(end) = handle_payload(t, acc, started, &p) {
                    return end;
                }
            }
            return End::Failed(MSG_LOST.into());
        };
        let Ok(bytes) = item else { return End::Failed(MSG_LOST.into()) };
        for p in parser.feed(&bytes) {
            if let Some(end) = handle_payload(t, acc, started, &p) {
                return end;
            }
        }
        if last_save.elapsed() >= SAVE_EVERY {
            last_save = Instant::now();
            save_progress(t, acc).await;
        }
    }
}

async fn stream_into(t: &GenTarget, body: Bytes, acc: &mut Acc, started: Instant) -> End {
    let Some(acct) = t.app.acct(&t.account) else {
        return End::Failed("机器所在的账号不存在了".into());
    };
    let headers = vec![
        ["content-type".to_string(), "application/json".to_string()],
        ["accept".to_string(), "text/event-stream".to_string()],
    ];
    let call = agent::service_request(&acct, &t.session, &t.plugin, Method::POST, &t.path, headers, body, HEAD_TIMEOUT);
    let resp = tokio::select! {
        _ = t.gen.cancel.notified() => return End::Stopped,
        r = call => r,
    };
    let resp = match resp {
        Ok(r) => r,
        Err(ServiceError::NotReady(s)) | Err(ServiceError::Failed(s)) => return End::Failed(s),
        Err(ServiceError::Timeout) => return End::Failed("机器 10 分钟都没有开始回答".into()),
    };
    if !(200..300).contains(&resp.status) {
        return End::Failed(read_error_body(resp).await);
    }
    read_body(t, resp.body, acc, started).await
}

async fn run_gen(t: GenTarget, body: Bytes, claim: RunClaim) {
    let _inflight = inflight_begin(&t.app, &t.account, &t.session, &t.plugin);
    let started = Instant::now();
    let mut acc = Acc::default();
    let end = stream_into(&t, body, &mut acc, started).await;
    acc.close(started.elapsed().as_millis() as i64);
    let (status, error) = match end {
        End::Done => ("done", None),
        End::Stopped => ("stopped", None),
        End::Truncated => ("done", Some(MSG_TRUNCATED.to_string())),
        End::Failed(e) => ("error", Some(e)),
    };
    let v = variant_from(&t.base, &acc, status, error.clone(), Some(now_ms()));
    let saved = save_variant(&t.app, &t.conv_id, &t.msg_id, t.idx, v).await;
    let message = saved.and_then(|m| serde_json::to_value(m).ok()).unwrap_or(Value::Null);
    drop(claim);
    let fin = match (status, &error) {
        ("error", Some(e)) => ("error".to_string(), json!({ "gen": t.gen.id, "message": message, "error": e })),
        _ => ("done".to_string(), json!({ "gen": t.gen.id, "message": message })),
    };
    t.gen.finish((fin.0, fin.1.to_string()));
    notify(&t.app, &t.conv_id, false);
    let (app, id) = (t.app.clone(), t.gen.id.clone());
    tokio::spawn(async move {
        tokio::time::sleep(GEN_KEEP).await;
        app.chat.gens.lock().unwrap().remove(&id);
    });
}

// ---------- handlers: conversations ----------

#[derive(Deserialize)]
struct ListQ {
    q: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
}

async fn list_conversations(State(app): State<AppState>, Query(q): Query<ListQ>) -> Response {
    let limit = q.limit.unwrap_or(100).clamp(1, 500);
    let (total, items) = list_page(&app, q.q.as_deref().unwrap_or(""), q.offset.unwrap_or(0), limit);
    Json(json!({ "total": total, "items": items })).into_response()
}

async fn get_conversation(State(app): State<AppState>, AxPath(id): AxPath<String>) -> Result<Response, ApiErr> {
    let conv = read_conv(&app, &id).await?;
    Ok(Json(conv).into_response())
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct PatchConv {
    title: Option<String>,
    system: Option<String>,
    params: Option<Value>,
    thinking: Option<Value>,
}

fn apply_patch(conv: &mut Conversation, p: PatchConv) -> Result<(), ApiErr> {
    if let Some(t) = p.title {
        let t = t.trim().to_string();
        if t.is_empty() {
            return Err(bad("标题不能为空"));
        }
        if t.chars().count() > 80 {
            return Err(bad("标题最多 80 个字"));
        }
        conv.title = t;
    }
    if let Some(s) = p.system {
        if s.chars().count() > MAX_SYSTEM_CHARS {
            return Err(bad("系统提示词太长了：最多 20000 个字"));
        }
        conv.system = s;
    }
    if let Some(v) = p.params {
        if !v.is_object() {
            return Err(bad("参数要是一个对象"));
        }
        conv.params = v;
    }
    if let Some(v) = p.thinking {
        let ok = v.is_boolean() || v.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 20);
        if !ok {
            return Err(bad("thinking 要是 true、false 或一个档位"));
        }
        conv.thinking = v;
    }
    Ok(())
}

async fn patch_conversation(
    State(app): State<AppState>,
    AxPath(id): AxPath<String>,
    Json(p): Json<PatchConv>,
) -> Result<Response, ApiErr> {
    modify(&app, &id, move |c| apply_patch(c, p)).await?;
    let s = summary_of(&app, &id).ok_or_else(|| not_found("找不到这个对话"))?;
    Ok(Json(s).into_response())
}

async fn delete_conversation(State(app): State<AppState>, AxPath(id): AxPath<String>) -> Result<Response, ApiErr> {
    if !valid_conv_id(&id) {
        return Err(not_found("找不到这个对话"));
    }
    if let Some(gid) = gen_of(&app, &id) {
        let gen = app.chat.gens.lock().unwrap().get(&gid).cloned();
        if let Some(g) = gen {
            g.cancel.notify_one();
        }
    }
    let lock = lock_of(&app, &id);
    {
        let _g = lock.lock().await;
        match tokio::fs::remove_file(conv_path(&app, &id)).await {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(not_found("找不到这个对话")),
            Err(e) => return Err(internal(e)),
        }
        app.chat.index.lock().unwrap().remove(&id);
    }
    notify(&app, &id, true);
    let app2 = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(600)).await;
        cleanup_files(&app2).await;
    });
    Ok(Json(json!({ "ok": true })).into_response())
}

#[derive(Deserialize)]
struct ActiveBody {
    active: usize,
}

fn assistant_mut<'a>(conv: &'a mut Conversation, mid: &str) -> Result<&'a mut AsstMsg, ApiErr> {
    for m in conv.messages.iter_mut() {
        if let Message::Assistant(a) = m {
            if a.id == mid {
                return Ok(a);
            }
        }
    }
    Err(not_found("找不到这条回答"))
}

async fn patch_message(
    State(app): State<AppState>,
    AxPath((id, mid)): AxPath<(String, String)>,
    Json(b): Json<ActiveBody>,
) -> Result<Response, ApiErr> {
    let msg = modify(&app, &id, move |c| {
        let a = assistant_mut(c, &mid)?;
        if b.active >= a.variants.len() {
            return Err(bad("没有这个版本"));
        }
        a.active = b.active;
        Ok(serde_json::to_value(Message::Assistant(a.clone())).unwrap_or(Value::Null))
    })
    .await?;
    Ok(Json(msg).into_response())
}

/// Delete a message: a user message takes its answer with it, an answer goes alone.
fn remove_message(conv: &mut Conversation, mid: &str) -> Result<(), ApiErr> {
    let pos = conv.messages.iter().position(|m| m.id() == mid).ok_or_else(|| not_found("找不到这条消息"))?;
    let is_user = matches!(conv.messages[pos], Message::User(_));
    conv.messages.remove(pos);
    if is_user && matches!(conv.messages.get(pos), Some(Message::Assistant(_))) {
        conv.messages.remove(pos);
    }
    Ok(())
}

async fn delete_message(
    State(app): State<AppState>,
    AxPath((id, mid)): AxPath<(String, String)>,
) -> Result<Response, ApiErr> {
    if gen_of(&app, &id).is_some() {
        return Err(conflict(MSG_BUSY));
    }
    modify(&app, &id, move |c| remove_message(c, &mid)).await?;
    Ok(Json(json!({ "ok": true })).into_response())
}

// ---------- handlers: answers ----------

async fn send(State(app): State<AppState>, Json(req): Json<GenReq>) -> Result<Response, ApiErr> {
    begin(app, Mode::Send, req).await
}

async fn regenerate(State(app): State<AppState>, Json(req): Json<GenReq>) -> Result<Response, ApiErr> {
    begin(app, Mode::Regenerate, req).await
}

async fn edit(State(app): State<AppState>, Json(req): Json<GenReq>) -> Result<Response, ApiErr> {
    begin(app, Mode::Edit, req).await
}

fn gen_by_id(app: &AppState, id: &str) -> Result<Arc<Gen>, ApiErr> {
    app.chat.gens.lock().unwrap().get(id).cloned().ok_or_else(|| not_found("这个回答已经结束了"))
}

async fn follow_gen(State(app): State<AppState>, AxPath(id): AxPath<String>) -> Result<Response, ApiErr> {
    let gen = gen_by_id(&app, &id)?;
    let (first, rx) = gen.subscribe_late();
    Ok(sse_response(make_stream(gen, first, rx)))
}

async fn stop_gen(State(app): State<AppState>, AxPath(id): AxPath<String>) -> Result<Response, ApiErr> {
    let gen = gen_by_id(&app, &id)?;
    if !gen.ended() {
        gen.cancel.notify_one();
        for _ in 0..100 {
            if gen.ended() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
    let conv = read_conv(&app, &gen.conv).await?;
    let msg = conv.messages.iter().find(|m| m.id() == gen.msg).ok_or_else(|| not_found("找不到这条回答"))?;
    Ok(Json(json!({ "message": msg })).into_response())
}

// ---------- handlers: caps, presets, files ----------

#[derive(Deserialize)]
struct CapsQ {
    plugin: Option<String>,
    machine: Option<String>,
}

async fn get_caps(State(app): State<AppState>, Query(q): Query<CapsQ>) -> Result<Response, ApiErr> {
    let plugin = q.plugin.unwrap_or_default();
    if plugin.is_empty() {
        return Err(bad("缺少 plugin"));
    }
    chat_api(&app, &plugin)?;
    let inst = find_instance(&app, &plugin, q.machine.as_deref().unwrap_or(""))?;
    Ok(Json(caps(&app, &inst).await).into_response())
}

async fn presets_modify<T, F>(app: &AppState, f: F) -> Result<T, ApiErr>
where
    F: FnOnce(&mut Vec<Preset>) -> Result<T, ApiErr> + Send,
    T: Send,
{
    let _g = app.chat.presets_lock.lock().await;
    let mut file = read_presets(app).await;
    let out = f(&mut file.items)?;
    file.v = 1;
    let data = serde_json::to_vec(&file).map_err(internal)?;
    write_atomic_async(presets_path(app), data).await?;
    Ok(out)
}

async fn read_presets(app: &AppState) -> PresetFile {
    match tokio::fs::read(presets_path(app)).await {
        Ok(b) => serde_json::from_slice(&b).unwrap_or_default(),
        Err(_) => PresetFile::default(),
    }
}

fn check_preset_name(name: &str) -> Result<String, ApiErr> {
    let n = name.trim().to_string();
    if n.is_empty() {
        return Err(bad("名字不能为空"));
    }
    if n.chars().count() > 40 {
        return Err(bad("名字最多 40 个字"));
    }
    Ok(n)
}

fn check_preset_system(s: &str) -> Result<(), ApiErr> {
    if s.chars().count() > MAX_SYSTEM_CHARS {
        return Err(bad("系统提示词太长了：最多 20000 个字"));
    }
    Ok(())
}

async fn list_presets(State(app): State<AppState>) -> Response {
    Json(json!({ "items": read_presets(&app).await.items })).into_response()
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct PresetBody {
    name: Option<String>,
    system: Option<String>,
}

async fn add_preset(State(app): State<AppState>, Json(b): Json<PresetBody>) -> Result<Response, ApiErr> {
    let name = check_preset_name(&b.name.unwrap_or_default())?;
    let system = b.system.unwrap_or_default();
    check_preset_system(&system)?;
    let item = presets_modify(&app, move |items| {
        if items.len() >= MAX_PRESETS {
            return Err(bad("预设太多了：最多 200 个"));
        }
        if items.iter().any(|p| p.name == name) {
            return Err(conflict("已经有同名的预设了"));
        }
        let p = Preset { id: new_id("p_", 8).to_lowercase(), name, system, created: now_ms() };
        items.push(p.clone());
        Ok(p)
    })
    .await?;
    Ok(Json(item).into_response())
}

async fn patch_preset(
    State(app): State<AppState>,
    AxPath(id): AxPath<String>,
    Json(b): Json<PresetBody>,
) -> Result<Response, ApiErr> {
    let name = match &b.name {
        Some(n) => Some(check_preset_name(n)?),
        None => None,
    };
    if let Some(s) = &b.system {
        check_preset_system(s)?;
    }
    let item = presets_modify(&app, move |items| {
        if let Some(n) = &name {
            if items.iter().any(|p| p.name == *n && p.id != id) {
                return Err(conflict("已经有同名的预设了"));
            }
        }
        let p = items.iter_mut().find(|p| p.id == id).ok_or_else(|| not_found("找不到这个预设"))?;
        if let Some(n) = name {
            p.name = n;
        }
        if let Some(s) = b.system {
            p.system = s;
        }
        Ok(p.clone())
    })
    .await?;
    Ok(Json(item).into_response())
}

async fn delete_preset(State(app): State<AppState>, AxPath(id): AxPath<String>) -> Result<Response, ApiErr> {
    presets_modify(&app, move |items| {
        let before = items.len();
        items.retain(|p| p.id != id);
        if items.len() == before {
            return Err(not_found("找不到这个预设"));
        }
        Ok(())
    })
    .await?;
    Ok(Json(json!({ "ok": true })).into_response())
}

#[derive(Deserialize)]
struct FileQ {
    size: Option<String>,
}

fn file_response(bytes: Vec<u8>, mime: &'static str) -> Response {
    (
        [(header::CONTENT_TYPE, mime), (header::CACHE_CONTROL, "private, max-age=31536000, immutable")],
        Body::from(bytes),
    )
        .into_response()
}

async fn get_file(
    State(app): State<AppState>,
    AxPath(name): AxPath<String>,
    Query(q): Query<FileQ>,
) -> Result<Response, ApiErr> {
    if !valid_file_name(&name) {
        return Err(not_found("找不到这张图片"));
    }
    let src = files_dir(&app).join(&name);
    let ext = name.rsplit('.').next().unwrap_or("").to_string();
    let (max, quality, tag) = match q.size.as_deref() {
        Some("thumb") => (480u32, 80u8, "thumb"),
        Some("view") => (2048, 90, "view"),
        _ => {
            let b = tokio::fs::read(&src).await.map_err(|_| not_found("找不到这张图片"))?;
            return Ok(file_response(b, mime_of(&ext)));
        }
    };
    let stem = name.split('.').next().unwrap_or("");
    let cached = thumbs_dir(&app).join(format!("{stem}-{tag}.jpg"));
    if let Ok(b) = tokio::fs::read(&cached).await {
        return Ok(file_response(b, "image/jpeg"));
    }
    if !src.is_file() {
        return Err(not_found("找不到这张图片"));
    }
    let (s2, c2) = (src.clone(), cached.clone());
    let made = tokio::task::spawn_blocking(move || {
        let b = library::make_thumb(&s2, max, quality)?;
        if let Some(d) = c2.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = write_atomic(&c2, &b);
        Ok::<Vec<u8>, String>(b)
    })
    .await
    .map_err(internal)?;
    match made {
        Ok(b) => Ok(file_response(b, "image/jpeg")),
        Err(_) => {
            // a picture the decoder cannot read (a GIF): the original
            let b = tokio::fs::read(&src).await.map_err(|_| not_found("找不到这张图片"))?;
            Ok(file_response(b, mime_of(&ext)))
        }
    }
}

// ---------- export ----------

/// `2026-12-13 14:30` in UTC+8.
pub fn fmt_time(ms: i64) -> String {
    let Some(d) = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms) else { return String::new() };
    let off = chrono::FixedOffset::east_opt(8 * 3600).unwrap_or_else(|| chrono::FixedOffset::east_opt(0).unwrap());
    d.with_timezone(&off).format("%Y-%m-%d %H:%M").to_string()
}

/// `/\:*?"<>|` and control characters become `_`; at most `max` characters.
pub fn safe_name(s: &str, max: usize) -> String {
    let t: String = s.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '_' } else { c }).collect();
    t.trim().chars().take(max).collect()
}

fn pct_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// The Markdown of a conversation, and its pictures as (name in the zip, stored file).
pub fn export_markdown(conv: &Conversation, plugin_name: &str, exported_at: &str) -> (String, Vec<(String, String)>) {
    let mut md = format!("# {}\n\n- 导出时间：{exported_at}\n", conv.title);
    let model = model_of(conv);
    if !model.is_empty() {
        md.push_str(&format!("- 模型：{model}（{plugin_name}）\n"));
    }
    md.push('\n');
    if !conv.system.trim().is_empty() {
        md.push_str("## 系统提示词\n\n");
        for l in conv.system.lines() {
            md.push_str(&format!("> {l}\n").replace("> \n", ">\n"));
        }
        md.push('\n');
    }
    let mut files: Vec<(String, String)> = Vec::new();
    for m in &conv.messages {
        match m {
            Message::User(u) => {
                md.push_str(&format!("## 我 · {}\n\n", fmt_time(u.at)));
                if !u.text.is_empty() {
                    md.push_str(&format!("{}\n\n", u.text));
                }
                for img in &u.images {
                    let arch = format!("{}-{}", files.len() + 1, safe_name(&img.name, 60));
                    md.push_str(&format!("![{}](images/{arch})\n\n", img.name));
                    files.push((arch, img.file.clone()));
                }
            }
            Message::Assistant(a) => {
                let Some(v) = a.variants.get(a.active) else { continue };
                let who = if v.model.is_empty() { "助手" } else { v.model.as_str() };
                let at = if v.started > 0 { v.started } else { a.at };
                md.push_str(&format!("## {who} · {}\n\n", fmt_time(at)));
                if !v.reasoning.trim().is_empty() {
                    let head = match v.reasoning_ms {
                        Some(ms) => format!("思考过程（{} 秒）", (ms + 500) / 1000),
                        None => "思考过程".to_string(),
                    };
                    md.push_str(&format!(
                        "<details><summary>{head}</summary>\n\n{}\n\n</details>\n\n",
                        v.reasoning.trim()
                    ));
                }
                if !v.content.is_empty() {
                    md.push_str(&format!("{}\n\n", v.content));
                }
                match v.status.as_str() {
                    "stopped" => md.push_str("（回答被停止了）\n\n"),
                    "error" | "interrupted" => {
                        md.push_str(&format!("（出错了：{}）\n\n", v.error.clone().unwrap_or_default()))
                    }
                    _ => {}
                }
            }
        }
    }
    (md.trim_end().to_string() + "\n", files)
}

fn zip_export(base: &str, md: &str, dir: &Path, files: &[(String, String)]) -> Result<Vec<u8>, String> {
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::<u8>::new()));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    w.start_file(format!("{base}.md"), opts).map_err(|e| e.to_string())?;
    w.write_all(md.as_bytes()).map_err(|e| e.to_string())?;
    for (arch, file) in files {
        let Ok(data) = std::fs::read(dir.join(file)) else { continue };
        w.start_file(format!("images/{arch}"), opts).map_err(|e| e.to_string())?;
        w.write_all(&data).map_err(|e| e.to_string())?;
    }
    Ok(w.finish().map_err(|e| e.to_string())?.into_inner())
}

async fn export_conversation(State(app): State<AppState>, AxPath(id): AxPath<String>) -> Result<Response, ApiErr> {
    let conv = read_conv(&app, &id).await?;
    let plugin_name = plugins::get(&app, &conv.plugin).map(|p| p.name()).unwrap_or_else(|| conv.plugin.clone());
    let (md, files) = export_markdown(&conv, &plugin_name, &fmt_time(now_ms()));
    let mut base = safe_name(&conv.title, 60);
    if base.is_empty() {
        base = "对话".to_string();
    }
    let (bytes, ext, mime) = if files.is_empty() {
        (md.into_bytes(), "md", "text/markdown; charset=utf-8")
    } else {
        let (dir, b2) = (files_dir(&app), base.clone());
        let zipped = tokio::task::spawn_blocking(move || zip_export(&b2, &md, &dir, &files))
            .await
            .map_err(internal)?
            .map_err(internal)?;
        (zipped, "zip", "application/zip")
    };
    let disp = format!("attachment; filename*=UTF-8''{}", pct_encode(&format!("{base}.{ext}")));
    let disp = HeaderValue::from_str(&disp).map_err(internal)?;
    Ok(([(header::CONTENT_TYPE, HeaderValue::from_static(mime)), (header::CONTENT_DISPOSITION, disp)], bytes)
        .into_response())
}

// ---------- routes ----------

/// The browser API, behind the login.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/chat/conversations", get(list_conversations))
        .route(
            "/api/chat/conversations/:id",
            get(get_conversation).patch(patch_conversation).delete(delete_conversation),
        )
        .route("/api/chat/conversations/:id/export", get(export_conversation))
        .route("/api/chat/conversations/:id/messages/:mid", patch(patch_message).delete(delete_message))
        .route("/api/chat/send", post(send))
        .route("/api/chat/regenerate", post(regenerate))
        .route("/api/chat/edit", post(edit))
        .route("/api/chat/gens/:gen", get(follow_gen))
        .route("/api/chat/gens/:gen/stop", post(stop_gen))
        .route("/api/chat/caps", get(get_caps))
        .route("/api/chat/presets", get(list_presets).post(add_preset))
        .route("/api/chat/presets/:id", patch(patch_preset).delete(delete_preset))
        .route("/api/chat/files/:name", get(get_file))
}

// ---------- tests ----------

#[cfg(test)]
mod tests {
    use super::*;

    const SPEC_JSON: &str = r#"{
      "v": 1, "id": "c_k3f9a2b7x1q0", "title": "猫为什么喜欢纸箱", "created": 1765612800000,
      "updated": 1765613100000, "plugin": "llama-chat", "system": "你是一个耐心的助手，回答用中文。",
      "params": { "custom": true, "temperature": 0.6 }, "thinking": true,
      "messages": [
        { "id": "m_a1b2c3d4e5", "role": "user", "at": 1765612800000, "text": "这张图里是什么？",
          "images": [ { "file": "3f2a9c01d4e5b6a7c8d9e0f1a2b3c4d5.png", "name": "cat.png", "lib": "uploads/cat.png",
                        "w": 1024, "h": 768, "size": 183402 } ],
          "edited": null },
        { "id": "m_f6g7h8i9j0", "role": "assistant", "at": 1765612801000, "active": 0,
          "variants": [
            { "content": "图里是一只橘猫……", "reasoning": "用户发了一张图……", "status": "done", "gen": null,
              "plugin": "llama-chat", "model": "qwen3-8b", "machine": "default/grab-1765341021",
              "started": 1765612801000, "ended": 1765612810000, "first_token_ms": 820, "reasoning_ms": 4200,
              "finish": "stop", "usage": { "prompt_tokens": 1280, "completion_tokens": 300 },
              "speed": { "prompt": 1200.5, "predicted": 45.2 },
              "options": { "reasoning_effort": "none", "temperature": 0.6 }, "thinking": true, "error": null }
          ] }
      ]
    }"#;

    fn spec_conv() -> Conversation {
        serde_json::from_str(SPEC_JSON).unwrap()
    }

    fn user(id: &str, text: &str, images: Vec<Image>) -> Message {
        Message::User(UserMsg { id: id.into(), at: 1, text: text.into(), images, edited: None })
    }

    fn answer(id: &str, content: &str, status: &str) -> Message {
        let v = Variant { content: content.into(), status: status.into(), model: "m".into(), ..Default::default() };
        Message::Assistant(AsstMsg { id: id.into(), at: 2, active: 0, variants: vec![v] })
    }

    fn img(file: &str, name: &str) -> Image {
        Image { file: file.into(), name: name.into(), w: 10, h: 10, ..Default::default() }
    }

    #[test]
    fn conversation_round_trip() {
        let c = spec_conv();
        assert_eq!(c.messages.len(), 2);
        let Message::Assistant(a) = &c.messages[1] else { panic!("assistant expected") };
        assert_eq!(a.variants[0].reasoning_ms, Some(4200));
        assert_eq!(a.variants[0].gen, None);
        let text = serde_json::to_string(&c).unwrap();
        let back: Conversation = serde_json::from_str(&text).unwrap();
        assert_eq!(c, back);
        let v: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["messages"][0]["role"], "user");
        assert!(v["messages"][0]["edited"].is_null());
        assert_eq!(v["messages"][1]["role"], "assistant");
        assert_eq!(v["messages"][1]["variants"][0]["usage"]["prompt_tokens"], 1280);
    }

    #[test]
    fn request_thinking_off_and_on() {
        let hist = vec![ChatMsg { role: "user", text: "你好".into(), images: vec![] }];
        let off = request_fields(&json!(false), &[], &Map::new());
        let body = build_request("qwen3-8b", "你是助手", &hist, &off);
        assert_eq!(body["model"], "qwen3-8b");
        assert_eq!(body["stream"], true);
        assert_eq!(body["stream_options"]["include_usage"], true);
        assert_eq!(body["reasoning_effort"], "none");
        assert_eq!(body["chat_template_kwargs"]["enable_thinking"], false);
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["messages"][1]["content"], "你好");
        let on = request_fields(&json!(true), &[], &Map::new());
        let body = build_request("m", "", &hist, &on);
        assert!(body.get("reasoning_effort").is_none());
        assert!(body.get("chat_template_kwargs").is_none());
        assert_eq!(body["messages"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn request_level_and_options_merge() {
        let levels = vec!["low".to_string(), "high".to_string()];
        let f = request_fields(&json!("high"), &levels, &Map::new());
        assert_eq!(f["reasoning_effort"], "high");
        let f = request_fields(&json!("max"), &levels, &Map::new());
        assert!(f.get("reasoning_effort").is_none());
        let opts: Map<String, Value> =
            serde_json::from_value(json!({ "temperature": 0.6, "chat_template_kwargs": { "thinking": false },
                                           "reasoning_effort": "low" }))
            .unwrap();
        let f = request_fields(&json!(false), &[], &opts);
        assert_eq!(f["chat_template_kwargs"]["enable_thinking"], false);
        assert_eq!(f["chat_template_kwargs"]["thinking"], false);
        assert_eq!(f["reasoning_effort"], "low");
        assert_eq!(f["temperature"], 0.6);
    }

    #[test]
    fn options_checked() {
        assert!(check_options(&json!({ "temperature": 1 })).is_ok());
        assert!(check_options(&Value::Null).unwrap().is_empty());
        assert!(check_options(&json!({ "stream": false })).is_err());
        assert!(check_options(&json!({ "model": "x" })).is_err());
        assert!(check_options(&json!([1])).is_err());
    }

    #[test]
    fn history_with_pictures_and_merging() {
        let msgs = vec![
            user("m1", "看图", vec![img("a.png", "cat.png"), img("b.png", "dog.png")]),
            answer("m2", "<think>想想</think>是猫", "done"),
            user("m3", "再问", vec![]),
            answer("m4", "出错了", "error"),
            user("m5", "重来", vec![img("c.png", "x.png")]),
        ];
        let mut urls = HashMap::new();
        urls.insert("a.png".to_string(), "data:image/png;base64,AA".to_string());
        urls.insert("c.png".to_string(), "data:image/png;base64,CC".to_string());
        let h = collect_history(&msgs, &urls);
        assert_eq!(h.len(), 3);
        assert_eq!(h[0].images, vec!["data:image/png;base64,AA".to_string()]);
        assert!(h[0].text.contains("[图片：dog.png]"));
        assert_eq!(h[1].text, "是猫");
        assert_eq!(h[2].role, "user");
        assert_eq!(h[2].text, "再问\n\n重来");
        assert_eq!(h[2].images.len(), 1);
        let v = h[0].to_value();
        assert_eq!(v["content"][0]["type"], "text");
        assert_eq!(v["content"][1]["type"], "image_url");
        assert_eq!(v["content"][1]["image_url"]["url"], "data:image/png;base64,AA");
        // without a picture map: all become text
        let h = collect_history(&msgs, &HashMap::new());
        assert!(h[0].images.is_empty() && h[0].text.contains("[图片：cat.png]"));
    }

    #[test]
    fn newest_pictures_limited() {
        let msgs = vec![
            user("m1", "", vec![img("a.png", "a"), img("b.png", "b")]),
            answer("m2", "ok", "done"),
            user("m3", "", vec![img("c.png", "c")]),
        ];
        let f = newest_image_files(&msgs, 2);
        let names: Vec<&str> = f.iter().map(|x| x.0.as_str()).collect();
        assert_eq!(names, vec!["c.png", "b.png"]);
        assert_eq!(newest_image_files(&msgs, 16).len(), 3);
    }

    #[test]
    fn think_block_stripped() {
        assert_eq!(strip_think("<think>a</think>\n\nb"), "b");
        assert_eq!(strip_think("<think>unclosed"), "");
        assert_eq!(strip_think("plain <think>x</think>"), "plain <think>x</think>");
    }

    fn feed_all(p: &mut sse::Parser, data: &[u8], step: usize) -> Vec<String> {
        let mut out = Vec::new();
        for c in data.chunks(step) {
            out.extend(p.feed(c));
        }
        out
    }

    #[test]
    fn sse_split_chunks() {
        let text = "data: {\"choices\":[{\"delta\":{\"content\":\"你好\"}}]}\r\n\r\n: ping\n\ndata: [DONE]\n\n";
        for step in [1usize, 2, 3, 7, 1000] {
            let mut p = sse::Parser::default();
            let out = feed_all(&mut p, text.as_bytes(), step);
            assert_eq!(out.len(), 2, "step {step}");
            assert!(out[0].contains("你好"));
            assert_eq!(out[1], "[DONE]");
        }
    }

    #[test]
    fn sse_multi_data_and_finish() {
        let mut p = sse::Parser::default();
        let out = p.feed(b"data: a\ndata: b\n\ndata: tail");
        assert_eq!(out, vec!["a\nb".to_string()]);
        assert_eq!(p.finish(), vec!["tail".to_string()]);
    }

    #[test]
    fn sse_payloads() {
        let c = sse::parse_payload(r#"{"choices":[{"delta":{"reasoning_content":"想"},"finish_reason":null}]}"#);
        assert_eq!(c.reasoning, "想");
        assert!(c.content.is_empty() && c.finish.is_none());
        let c = sse::parse_payload(r#"{"choices":[{"delta":{"content":"答"},"finish_reason":"stop"}]}"#);
        assert_eq!(c.content, "答");
        assert_eq!(c.finish.as_deref(), Some("stop"));
        let c = sse::parse_payload(
            r#"{"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":34,"total_tokens":46},
                "timings":{"prompt_per_second":100.5,"predicted_per_second":40.0}}"#,
        );
        assert_eq!(c.usage.unwrap()["completion_tokens"], 34);
        assert_eq!(c.timings.unwrap()["predicted"], 40.0);
        assert!(sse::parse_payload("[DONE]").done);
        assert_eq!(sse::parse_payload("not json"), sse::Chunk::default());
        let c = sse::parse_payload(r#"{"error":{"message":"boom","type":"x"}}"#);
        assert_eq!(sse::error_text(&c.error.unwrap()), "boom");
        let e = json!({ "type": "exceed_context_size_error", "message": "too big", "n_prompt_tokens": 9000, "n_ctx": 8192 });
        assert!(sse::error_text(&e).contains("这次要 9000，模型最多 8192"));
        assert!(sse::error_from_body(400, r#"{"error":{"message":"bad"}}"#) == "bad");
        assert!(sse::error_from_body(502, "").contains("502"));
    }

    #[test]
    fn acc_timing_and_text() {
        let mut acc = Acc::default();
        let c = |content: &str, reasoning: &str| sse::Chunk {
            content: content.into(),
            reasoning: reasoning.into(),
            ..Default::default()
        };
        acc.apply(&c("", "想"), 800);
        acc.apply(&c("", "想想"), 1500);
        acc.apply(&c("答", ""), 5000);
        acc.apply(&c("案", ""), 5100);
        acc.close(6000);
        assert_eq!(acc.first_token_ms, Some(800));
        assert_eq!(acc.reasoning_ms, Some(4200));
        assert_eq!(acc.content, "答案");
        assert_eq!(acc.reasoning, "想想想");
        let mut only = Acc::default();
        only.apply(&c("", "想"), 100);
        only.close(1100);
        assert_eq!(only.reasoning_ms, Some(1000));
    }

    #[test]
    fn markdown_export() {
        let mut c = spec_conv();
        c.messages.push(user("m_x", "再来一个", vec![]));
        c.messages.push(answer("m_y", "没了", "stopped"));
        let (md, files) = export_markdown(&c, "对话模型", "2026-12-13 14:30");
        assert!(md.starts_with("# 猫为什么喜欢纸箱\n\n- 导出时间：2026-12-13 14:30\n- 模型：m（对话模型）\n"));
        assert!(md.contains("## 系统提示词\n\n> 你是一个耐心的助手，回答用中文。\n"));
        assert!(md.contains("## 我 · 2025-12-13 16:00\n\n这张图里是什么？\n\n![cat.png](images/1-cat.png)"));
        assert!(md.contains("## qwen3-8b · "));
        assert!(md.contains("<details><summary>思考过程（4 秒）</summary>\n\n用户发了一张图……\n\n</details>"));
        assert!(md.contains("图里是一只橘猫……"));
        assert!(md.contains("（回答被停止了）"));
        assert_eq!(files, vec![("1-cat.png".to_string(), "3f2a9c01d4e5b6a7c8d9e0f1a2b3c4d5.png".to_string())]);
        assert_eq!(safe_name("a/b:c*?.md", 60), "a_b_c__.md");
        assert_eq!(safe_name(&"长".repeat(100), 60).chars().count(), 60);
        assert_eq!(pct_encode("对话.md"), "%E5%AF%B9%E8%AF%9D.md");
    }

    #[test]
    fn caps_from_sample_props() {
        let full = json!({
            "default_generation_settings": { "n_ctx": 32768 },
            "modalities": { "vision": true },
            "reasoning_effort_levels": ["none", "default"]
        });
        let c = caps_from_props(Some(&full), true, false, "qwen3-8b", "llama-chat", "a/s");
        assert_eq!((c.n_ctx, c.vision, c.thinking.as_str()), (Some(32768), Some(true), "switch"));
        assert_eq!(c.levels, vec!["none", "default"]);
        let none = json!({ "n_ctx": 4096, "modalities": { "vision": false }, "reasoning_effort_levels": [] });
        let c = caps_from_props(Some(&none), true, true, "m", "p", "a/s");
        assert_eq!((c.n_ctx, c.vision, c.thinking.as_str()), (Some(4096), Some(false), "none"));
        let many = json!({ "reasoning_effort_levels": ["low", "medium", "high"] });
        let c = caps_from_props(Some(&many), true, false, "m", "p", "a/s");
        assert_eq!(c.thinking, "levels");
        assert_eq!(c.vision, None);
        assert_eq!(c.n_ctx, None);
        // missing fields: the switch shows
        let c = caps_from_props(Some(&json!({})), true, false, "m", "p", "a/s");
        assert_eq!((c.thinking.as_str(), c.vision, c.levels.len()), ("switch", None, 0));
        // no /props at all
        let c = caps_from_props(None, true, false, "m", "p", "a/s");
        assert!(c.ok && c.thinking == "switch" && c.vision.is_none());
        // api.caps none
        let c = caps_from_props(Some(&full), false, true, "m", "p", "a/s");
        assert_eq!((c.n_ctx, c.vision, c.thinking.as_str()), (None, Some(true), "switch"));
    }

    #[test]
    fn model_id_order() {
        assert_eq!(pick_model_id(Some("qwen3-8b"), Some("file.gguf"), "llama-chat"), "qwen3-8b");
        assert_eq!(pick_model_id(Some("  "), Some("file"), "llama-chat"), "file");
        assert_eq!(pick_model_id(None, Some("file"), "llama-chat"), "file");
        assert_eq!(pick_model_id(Some(""), None, "llama-chat"), "llama-chat");
    }

    fn base_variant() -> Variant {
        Variant { status: "streaming".into(), gen: Some("g_1".into()), ..Default::default() }
    }

    #[test]
    fn interrupted_marked() {
        let mut c = Conversation::default();
        c.messages.push(user("m1", "hi", vec![]));
        let mut a = answer("m2", "part", "streaming");
        if let Message::Assistant(x) = &mut a {
            x.variants[0].gen = Some("g_1".into());
        }
        c.messages.push(a);
        assert!(mark_interrupted(&mut c));
        let Message::Assistant(a) = &c.messages[1] else { panic!() };
        assert_eq!(a.variants[0].status, "interrupted");
        assert_eq!(a.variants[0].error.as_deref(), Some(MSG_RESTART));
        assert_eq!(a.variants[0].gen, None);
        assert!(!mark_interrupted(&mut c));
    }

    #[test]
    fn start_send_regenerate_edit() {
        let mut c = Conversation::default();
        let st = apply_start(&mut c, Mode::Send, None, "你好".into(), vec![], base_variant(), 5).unwrap();
        assert_eq!((c.messages.len(), st.pos, st.variant), (2, 1, 0));
        assert!(st.user.is_some());
        let Message::Assistant(a) = &mut c.messages[1] else { panic!() };
        a.variants[0].content = "嗨".into();
        a.variants[0].status = "done".into();
        let aid = a.id.clone();
        let uid = c.messages[0].id().to_string();
        // a second round, then regenerate the first answer: the second round goes away
        apply_start(&mut c, Mode::Send, None, "二".into(), vec![], base_variant(), 6).unwrap();
        assert_eq!(c.messages.len(), 4);
        let st = apply_start(&mut c, Mode::Regenerate, Some(&aid), String::new(), vec![], base_variant(), 7).unwrap();
        assert_eq!((c.messages.len(), st.variant), (2, 1));
        let Message::Assistant(a) = &c.messages[1] else { panic!() };
        assert_eq!((a.variants.len(), a.active), (2, 1));
        // edit the question: the answer is replaced
        let st = apply_start(&mut c, Mode::Edit, Some(&uid), "改了".into(), vec![], base_variant(), 8).unwrap();
        assert_eq!((c.messages.len(), st.pos), (2, 1));
        let Message::User(u) = &c.messages[0] else { panic!() };
        assert_eq!((u.text.as_str(), u.edited), ("改了", Some(8)));
        // regenerate on a user message is refused; unknown ids are 404
        assert!(apply_start(&mut c, Mode::Regenerate, Some(&uid), String::new(), vec![], base_variant(), 9).is_err());
        assert!(apply_start(&mut c, Mode::Edit, Some("nope"), String::new(), vec![], base_variant(), 9).is_err());
    }

    #[test]
    fn variants_capped() {
        let mut c = Conversation::default();
        apply_start(&mut c, Mode::Send, None, "q".into(), vec![], base_variant(), 1).unwrap();
        let aid = c.messages[1].id().to_string();
        for i in 0..12 {
            apply_start(&mut c, Mode::Regenerate, Some(&aid), String::new(), vec![], base_variant(), 2 + i).unwrap();
        }
        let Message::Assistant(a) = &c.messages[1] else { panic!() };
        assert_eq!((a.variants.len(), a.active), (MAX_VARIANTS, MAX_VARIANTS - 1));
    }

    #[test]
    fn message_removal() {
        let mut c = Conversation::default();
        c.messages = vec![user("m1", "a", vec![]), answer("m2", "b", "done"), user("m3", "c", vec![]), answer("m4", "d", "done")];
        remove_message(&mut c, "m3").unwrap();
        assert_eq!(c.messages.len(), 2);
        remove_message(&mut c, "m2").unwrap();
        assert_eq!(c.messages.len(), 1);
        assert!(remove_message(&mut c, "zz").is_err());
    }

    #[test]
    fn titles_and_ids() {
        assert_eq!(auto_title("\n  猫为什么喜欢纸箱\n第二行"), "猫为什么喜欢纸箱");
        assert_eq!(auto_title("   "), "新对话");
        assert_eq!(auto_title(&"a".repeat(50)).chars().count(), 30);
        assert!(valid_conv_id("c_k3f9a2b7x1q0"));
        assert!(!valid_conv_id("../x") && !valid_conv_id("c_") && !valid_conv_id("c_a/b"));
        assert!(valid_file_name("3f2a9c01d4e5b6a7c8d9e0f1a2b3c4d5.png"));
        assert!(!valid_file_name("../3f2a9c01d4e5b6a7c8d9e0f1a2b3c4d5.png") && !valid_file_name("abc.png"));
    }

    #[test]
    fn picture_sniffing() {
        let png = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0];
        assert_eq!(sniff_ext(&png), Some("png"));
        assert_eq!(sniff_ext(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("jpg"));
        assert_eq!(sniff_ext(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
        assert_eq!(sniff_ext(b"GIF89a\x10\x00\x20\x00"), Some("gif"));
        assert_eq!(image_dims(b"GIF89a\x10\x00\x20\x00", "gif"), (16, 32));
        assert_eq!(sniff_ext(b"<html>"), None);
    }

    #[test]
    fn summary_fields() {
        let c = spec_conv();
        let e = entry_of(&c, 100);
        assert_eq!(e.sum.count, 2);
        assert_eq!(e.sum.model, "qwen3-8b");
        assert_eq!(e.sum.preview, "图里是一只橘猫……");
        assert_eq!(e.files, vec!["3f2a9c01d4e5b6a7c8d9e0f1a2b3c4d5.png".to_string()]);
    }

    #[test]
    fn patch_validation() {
        let mut c = spec_conv();
        apply_patch(&mut c, PatchConv { title: Some(" 新名字 ".into()), thinking: Some(json!(false)), ..Default::default() })
            .unwrap();
        assert_eq!(c.title, "新名字");
        assert_eq!(c.thinking, json!(false));
        assert!(apply_patch(&mut c, PatchConv { title: Some("  ".into()), ..Default::default() }).is_err());
        assert!(apply_patch(&mut c, PatchConv { title: Some("长".repeat(81)), ..Default::default() }).is_err());
        assert!(apply_patch(&mut c, PatchConv { params: Some(json!(3)), ..Default::default() }).is_err());
        assert!(apply_patch(&mut c, PatchConv { thinking: Some(json!(3)), ..Default::default() }).is_err());
    }
}
