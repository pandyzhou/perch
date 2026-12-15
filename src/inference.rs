//! Shared by panel chat and `/v1`: deployment load, SSE framing and model discovery.
//! Each caller chooses its own deployment and interprets the events in its own protocol.

use std::{collections::HashMap, sync::Mutex, time::Duration};

use axum::{body::Bytes, http::Method};
use futures_util::StreamExt;
use serde::Serialize;
use serde_json::Value;

use crate::{
    agent::{self, ReadyInstance},
    plugins,
    state::AppState,
};

/// Requests count against an instance; cached metadata also has to match its deployment nonce.
#[derive(Default)]
pub struct InferenceState {
    inflight: Mutex<HashMap<String, usize>>,
    caps_cache: Mutex<HashMap<String, (String, Caps)>>,
    model_cache: Mutex<HashMap<String, (String, String)>>,
}

// ---------- requests in flight ----------

fn inflight_key(account: &str, session: &str, plugin: &str) -> String {
    format!("{account}\n{session}\n{plugin}")
}

/// Open requests per deployment (chat pages + API); the guard decrements on drop.
#[must_use = "keep the guard alive until the request ends"]
pub struct InflightGuard {
    app: AppState,
    key: String,
}

impl Drop for InflightGuard {
    fn drop(&mut self) {
        let mut m = self.app.inference.inflight.lock().unwrap();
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
    *app.inference.inflight.lock().unwrap().entry(key.clone()).or_insert(0) += 1;
    InflightGuard { app: app.clone(), key }
}

pub fn inflight_count(app: &AppState, account: &str, session: &str, plugin: &str) -> usize {
    app.inference.inflight.lock().unwrap().get(&inflight_key(account, session, plugin)).copied().unwrap_or(0)
}

// ---------- SSE framing ----------

/// Splits a byte stream into SSE events: chunks may be cut anywhere, lines end in `\n` or
/// `\r\n`, `:` lines are comments, several `data:` lines of one event are joined with `\n`.
#[derive(Default)]
pub struct SseParser {
    buf: Vec<u8>,
    data: Vec<String>,
    /// The `event:` name of the event being read.
    event: String,
}

impl SseParser {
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
pub struct ApiInfo {
    pub kind: String,
    pub path: String,
    caps: String,
    model_setting: Option<String>,
    vision: bool,
    pub image_max_px: u32,
}

pub fn api_info(app: &AppState, plugin: &str) -> Option<ApiInfo> {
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
    tokio::time::timeout(Duration::from_secs(10), read_metadata(resp.body)).await.ok()?
}

/// Only cache complete metadata: a syntactically valid prefix is not a successful response.
async fn read_metadata(mut body: agent::BodyStream) -> Option<Value> {
    let mut buf = Vec::new();
    while let Some(chunk) = body.next().await {
        let bytes = chunk.ok()?;
        if bytes.len() > (1 << 20) - buf.len() {
            return None;
        }
        buf.extend_from_slice(&bytes);
    }
    serde_json::from_slice(&buf).ok()
}

/// The caps as a pure function of `/props`.
fn caps_from_props(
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
        let m = app.inference.caps_cache.lock().unwrap();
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
        app.inference.caps_cache.lock().unwrap().insert(key, (inst.nonce.clone(), c.clone()));
    }
    c
}

/// The setting's deployed value, else the service's own id, else the plugin id.
fn pick_model_id(setting: Option<&str>, listed: Option<&str>, plugin: &str) -> String {
    let non_empty = |s: Option<&str>| s.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    non_empty(setting).or_else(|| non_empty(listed)).unwrap_or_else(|| plugin.to_string())
}

pub async fn model_id(app: &AppState, inst: &ReadyInstance) -> String {
    let key = inst_key(inst);
    let hit = {
        let m = app.inference.model_cache.lock().unwrap();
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
        app.inference.model_cache.lock().unwrap().insert(key, (inst.nonce.clone(), id.clone()));
    }
    id
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn only_complete_metadata_is_cacheable() {
        let (tx, body) = agent::BodyStream::for_test();
        tx.send(Ok(Bytes::from_static(br#"{"n_ctx":8192}"#))).unwrap();
        tx.send(Err(std::io::Error::other("disconnected"))).unwrap();
        drop(tx);
        assert!(read_metadata(body).await.is_none());

        let (tx, body) = agent::BodyStream::for_test();
        tx.send(Ok(Bytes::from_static(b"{}"))).unwrap();
        tx.send(Ok(Bytes::from(vec![b' '; 1 << 20]))).unwrap();
        drop(tx);
        assert!(read_metadata(body).await.is_none());

        let (tx, body) = agent::BodyStream::for_test();
        tx.send(Ok(Bytes::from_static(b"{\"n_ctx\":"))).unwrap();
        tx.send(Ok(Bytes::from_static(b"8192}"))).unwrap();
        drop(tx);
        assert_eq!(read_metadata(body).await, Some(json!({"n_ctx":8192})));
    }

    #[test]
    fn both_callers_share_load_and_release_their_own_slot() {
        let app = AppState::new(Default::default(), Default::default(), String::new(), String::new());
        let api = app.clone();
        let chat = inflight_begin(&app, "account", "session", "plugin");
        assert_eq!(inflight_count(&api, "account", "session", "plugin"), 1);
        let request = inflight_begin(&api, "account", "session", "plugin");
        assert_eq!(inflight_count(&app, "account", "session", "plugin"), 2);
        assert_eq!(inflight_count(&app, "other", "session", "plugin"), 0);
        assert_eq!(inflight_count(&app, "account", "other", "plugin"), 0);
        assert_eq!(inflight_count(&app, "account", "session", "other"), 0);
        drop(chat);
        assert_eq!(inflight_count(&api, "account", "session", "plugin"), 1);
        drop(request);
        assert!(app.inference.inflight.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_new_deployment_cannot_reuse_the_previous_model_or_caps() {
        let app = AppState::new(Default::default(), Default::default(), String::new(), String::new());
        let mut inst = ReadyInstance {
            account: "offline".into(), session: "s".into(), label: String::new(), plugin: "p".into(),
            nonce: "first".into(), ready_at: 0, settings: Default::default(),
        };
        let key = inst_key(&inst);
        let old = caps_from_props(Some(&json!({"n_ctx": 8192})), true, true, "old", "p", "offline/s");
        app.inference.caps_cache.lock().unwrap().insert(key.clone(), (inst.nonce.clone(), old));
        app.inference.model_cache.lock().unwrap().insert(key, (inst.nonce.clone(), "old".into()));
        assert_eq!(model_id(&app, &inst).await, "old");
        assert_eq!(caps(&app, &inst).await.n_ctx, Some(8192));
        inst.nonce = "second".into();
        // No account is present: no service calls, just the plugin id fallback and default caps.
        assert_eq!(model_id(&app, &inst).await, "p");
        let fresh = caps(&app, &inst).await;
        assert_eq!(fresh.model, "p");
        assert_eq!(fresh.n_ctx, None);
    }

    #[test]
    fn named_multiline_events_survive_every_byte_boundary() {
        let wire = "event: ignored\r\n\r\n: ping\r\nevent: delta\r\ndata: 你好\r\ndata: world\r\n\r\ndata: end\n\n".as_bytes();
        for split in 0..=wire.len() {
            let mut parser = SseParser::default();
            let mut events = parser.feed_events(&wire[..split]);
            events.extend(parser.feed_events(&wire[split..]));
            let expected = [("delta".to_string(), "你好\nworld".to_string()), (String::new(), "end".to_string())];
            assert_eq!(events, expected, "split {split}");
            assert!(parser.finish().is_empty());
        }
    }

    fn feed_all(p: &mut SseParser, data: &[u8], step: usize) -> Vec<String> {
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
            let mut p = SseParser::default();
            let out = feed_all(&mut p, text.as_bytes(), step);
            assert_eq!(out.len(), 2, "step {step}");
            assert!(out[0].contains("你好"));
            assert_eq!(out[1], "[DONE]");
        }
    }

    #[test]
    fn sse_multi_data_and_finish() {
        let mut p = SseParser::default();
        let out = p.feed(b"data: a\ndata: b\n\ndata: tail");
        assert_eq!(out, vec!["a\nb".to_string()]);
        assert_eq!(p.finish(), vec!["tail".to_string()]);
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
}
