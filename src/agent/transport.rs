//! Agent tunnel, plugin proxy and service requests. Control messages go to the deployment service.

use std::{
    collections::HashMap,
    io,
    pin::Pin,
    sync::{atomic::{AtomicU32, Ordering}, Arc, Mutex},
    task::{Context, Poll},
    time::Duration,
};

use axum::{
    body::{Body, Bytes},
    extract::ws::{Message, WebSocket, WebSocketUpgrade},
    http::{header, HeaderMap, HeaderName, HeaderValue, Method, StatusCode},
    response::{Html, IntoResponse, Response},
    Json,
};
use futures_util::{SinkExt, Stream, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{mpsc, oneshot};
use tokio_stream::wrappers::UnboundedReceiverStream;

use crate::{plugins, state::Acct};
use super::{
    deployment::on_control,
    instances::{last_line, push_line, Phase},
    mirror::{is_page, machine_tab_label, serve_static, with_tab_label, PageScripts, HASHED_ASSET},
    views::{push_agent, push_all_instances},
};

const BODY_CHUNK: usize = 256 * 1024;
/// Under the reverse proxy's 60 s read timeout.
const HEAD_TIMEOUT: Duration = Duration::from_secs(55);

// tunnel frames: 1 byte type + 4 byte stream id (big endian) + payload
const T_HTTP_REQ: u8 = 0x01;
const T_HTTP_BODY: u8 = 0x02;
const T_HTTP_END: u8 = 0x03;
const T_WS_OPEN: u8 = 0x10;
const T_WS_TEXT: u8 = 0x11;
const T_WS_BIN: u8 = 0x12;
const T_WS_CLOSE: u8 = 0x13;
const T_CANCEL: u8 = 0x20;
const T_STOP: u8 = 0x21;
const T_CTRL: u8 = 0x30;
const R_HEAD: u8 = 0x81;
const R_BODY: u8 = 0x82;
const R_END: u8 = 0x83;
const R_ERR: u8 = 0x84;
const R_WS_OPENED: u8 = 0x90;
const R_WS_TEXT: u8 = 0x91;
const R_WS_BIN: u8 = 0x92;
const R_WS_CLOSE: u8 = 0x93;
const R_CTRL: u8 = 0xB0;

// ---------- tunnel ----------

pub(super) struct Tunnel {
    /// The hash of the token this connection was made with.
    hash: String,
    tx: mpsc::UnboundedSender<Message>,
    /// None once disconnected: a request which just selected this tunnel must
    /// fail immediately, even if it registers after the last frame was read.
    streams: Mutex<Option<HashMap<u32, StreamTx>>>,
    next: AtomicU32,
}

enum StreamTx {
    Http {
        head: Option<oneshot::Sender<Result<RespHead, String>>>,
        body: mpsc::UnboundedSender<Result<Bytes, io::Error>>,
    },
    Ws(mpsc::UnboundedSender<WsEvt>),
}

struct RespHead {
    status: u16,
    headers: Vec<[String; 2]>,
}

#[derive(Deserialize)]
struct HeadMsg {
    s: u16,
    h: Vec<[String; 2]>,
}

enum WsEvt {
    Opened(Result<(), String>),
    Text(String),
    Binary(Vec<u8>),
    Close,
}

impl Tunnel {
    pub(super) fn token_hash(&self) -> &str {
        &self.hash
    }

    pub(super) fn stop_agent(&self) {
        self.send(T_STOP, 0, &[]);
        self.shutdown();
    }

    pub(super) fn control(&self, msg: &Value) {
        self.send(T_CTRL, 0, msg.to_string().as_bytes());
    }

    fn send(&self, kind: u8, id: u32, payload: &[u8]) -> bool {
        let mut v = Vec::with_capacity(5 + payload.len());
        v.push(kind);
        v.extend_from_slice(&id.to_be_bytes());
        v.extend_from_slice(payload);
        self.tx.send(Message::Binary(v)).is_ok()
    }

    fn open(&self, s: StreamTx) -> Option<u32> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.streams.lock().unwrap().as_mut()?.insert(id, s);
        Some(id)
    }

    /// Abandon a stream (the browser went away); tells the agent if it was still open.
    fn cancel(&self, id: u32) {
        if self.streams.lock().unwrap().as_mut().and_then(|m| m.remove(&id)).is_some() {
            self.send(T_CANCEL, id, &[]);
        }
    }

    /// R_END removes a finished stream. A connection lost without it must not
    /// turn a truncated body into a successful EOF. Dropping a pending head wakes its caller.
    fn close_all(&self) {
        let Some(streams) = self.streams.lock().unwrap().take() else { return };
        for stream in streams.into_values() {
            if let StreamTx::Http { head: None, body } = stream {
                let _ = body.send(Err(io::Error::new(io::ErrorKind::UnexpectedEof, "与插件的连接断开了")));
            }
        }
    }

    fn shutdown(&self) {
        self.close_all();
        let _ = self.tx.send(Message::Close(None));
    }

    /// Hand a frame from the agent to its stream; a control message is returned.
    fn dispatch(&self, b: &[u8]) -> Option<Value> {
        if b.len() < 5 {
            return None;
        }
        let (kind, id, p) = (b[0], u32::from_be_bytes([b[1], b[2], b[3], b[4]]), &b[5..]);
        if kind == R_CTRL {
            return serde_json::from_slice(p).ok();
        }
        let mut streams = self.streams.lock().unwrap();
        let streams = streams.as_mut()?;
        match kind {
            R_HEAD => {
                if let Some(StreamTx::Http { head, .. }) = streams.get_mut(&id) {
                    if let Some(h) = head.take() {
                        let parsed = serde_json::from_slice::<HeadMsg>(p)
                            .map(|m| RespHead { status: m.s, headers: m.h })
                            .map_err(|e| e.to_string());
                        let _ = h.send(parsed);
                    }
                }
            }
            R_BODY => {
                let gone = match streams.get(&id) {
                    Some(StreamTx::Http { body, .. }) => body.send(Ok(Bytes::copy_from_slice(p))).is_err(),
                    _ => false,
                };
                if gone {
                    streams.remove(&id);
                    self.send(T_CANCEL, id, &[]);
                }
            }
            R_END => {
                streams.remove(&id);
            }
            R_ERR => {
                let msg = serde_json::from_slice::<Value>(p)
                    .ok()
                    .and_then(|v| v["e"].as_str().map(str::to_string))
                    .unwrap_or_else(|| "请求失败".into());
                match streams.remove(&id) {
                    Some(StreamTx::Http { head: Some(h), .. }) => {
                        let _ = h.send(Err(msg));
                    }
                    Some(StreamTx::Http { head: None, body }) => {
                        let _ = body.send(Err(io::Error::other(msg)));
                    }
                    Some(StreamTx::Ws(tx)) => {
                        let _ = tx.send(WsEvt::Opened(Err(msg)));
                    }
                    None => {}
                }
            }
            R_WS_OPENED => {
                if let Some(StreamTx::Ws(tx)) = streams.get(&id) {
                    let v: Value = serde_json::from_slice(p).unwrap_or_default();
                    let r = if v["ok"].as_bool().unwrap_or(false) {
                        Ok(())
                    } else {
                        Err(v["e"].as_str().unwrap_or("连接插件服务失败").to_string())
                    };
                    let _ = tx.send(WsEvt::Opened(r));
                }
            }
            R_WS_TEXT => {
                if let Some(StreamTx::Ws(tx)) = streams.get(&id) {
                    let _ = tx.send(WsEvt::Text(String::from_utf8_lossy(p).into_owned()));
                }
            }
            R_WS_BIN => {
                if let Some(StreamTx::Ws(tx)) = streams.get(&id) {
                    let _ = tx.send(WsEvt::Binary(p.to_vec()));
                }
            }
            R_WS_CLOSE => {
                if let Some(StreamTx::Ws(tx)) = streams.remove(&id) {
                    let _ = tx.send(WsEvt::Close);
                }
            }
            _ => {}
        }
        None
    }
}

/// The agent's WebSocket: the tunnel to the plugins' services, and control messages.
pub async fn serve(acct: Acct, session: String, hash: String, socket: WebSocket) {
    let (tx, mut rx) = mpsc::unbounded_channel::<Message>();
    let tunnel = Arc::new(Tunnel {
        hash,
        tx,
        streams: Mutex::new(Some(HashMap::new())),
        next: AtomicU32::new(1),
    });
    let old = {
        let mut map = acct.rt.agents.lock().unwrap();
        let Some(m) = map.get_mut(&session).filter(|m| m.accepts_tunnel(tunnel.token_hash())) else { return };
        // Wait for this connection's hello before trusting any previous capability.
        m.version = None;
        m.comfy_runtime = false;
        m.tunnel.replace(tunnel.clone())
    };
    if let Some(old) = old {
        old.shutdown();
    }
    push_agent(&acct, &session);
    push_all_instances(&acct, &session);
    acct.log("info", format!("{session} 上的代理程序已连上面板"));
    let (mut sink, mut stream) = socket.split();
    let writer = tokio::spawn(async move {
        // keep the connection alive through the reverse proxy's idle timeout
        let mut ping = tokio::time::interval(Duration::from_secs(20));
        ping.tick().await;
        loop {
            tokio::select! {
                m = rx.recv() => match m {
                    Some(m) => {
                        let closing = matches!(m, Message::Close(_));
                        if sink.send(m).await.is_err() || closing {
                            break;
                        }
                    }
                    None => break,
                },
                _ = ping.tick() => {
                    if sink.send(Message::Ping(Vec::new())).await.is_err() {
                        break;
                    }
                }
            }
        }
        let _ = sink.close().await;
    });
    while let Some(Ok(msg)) = stream.next().await {
        match msg {
            Message::Binary(b) => {
                if let Some(ctrl) = tunnel.dispatch(&b) {
                    on_control(&acct, &session, &tunnel, &ctrl);
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }
    writer.abort();
    tunnel.close_all();
    {
        let mut map = acct.rt.agents.lock().unwrap();
        match map.get_mut(&session) {
            Some(m) if m.tunnel.as_ref().is_some_and(|t| Arc::ptr_eq(t, &tunnel)) => {
                m.tunnel = None;
                for inst in m.instances.values_mut() {
                    push_line(inst, "代理程序与面板的连接断开，等待重连".into());
                }
            }
            _ => return,
        }
    }
    acct.log("warn", format!("{session} 上的代理程序与面板的连接断开，等待重连"));
    push_agent(&acct, &session);
    push_all_instances(&acct, &session);
}

// ---------- the plugins' pages, through the tunnel ----------

fn hop_by_hop(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "connection" | "keep-alive" | "proxy-authenticate" | "proxy-authorization" | "te" | "trailer" | "trailers"
            | "transfer-encoding" | "upgrade"
    )
}

/// Request headers passed to a service. Origin and the Sec-Fetch headers go: a service may
/// reject a loopback Host with a foreign Origin, and the panel checked them already.
fn forward_headers(h: &HeaderMap, comfy_page: bool) -> Vec<[String; 2]> {
    let mut headers: Vec<_> = h.iter()
        .filter(|(k, _)| {
            let k = k.as_str();
            !(hop_by_hop(k)
                || matches!(
                    k,
                    "host" | "cookie" | "authorization" | "origin" | "referer" | "content-length" | "x-forwarded-for"
                        | "x-forwarded-proto" | "x-forwarded-port" | "x-real-ip" | "remote-host"
                )
                || k.starts_with("sec-fetch-")
                || k.starts_with("sec-websocket-"))
        })
        .map(|(k, v)| [k.as_str().to_string(), v.as_bytes().iter().map(|&b| b as char).collect()])
        .collect();
    if comfy_page {
        // The agent passes compressed bodies through untouched. Request a complete,
        // plain index so an upstream 304 cannot reuse a page with an older module.
        headers.retain(|[k, _]| !matches!(k.as_str(), "accept-encoding" | "if-none-match" | "if-modified-since" | "range" | "if-range"));
        headers.push(["accept-encoding".into(), "identity".into()]);
    }
    headers
}

/// Latin-1 text back to the original header bytes.
fn latin1(s: &str) -> Option<Vec<u8>> {
    s.chars().map(|c| u8::try_from(u32::from(c)).ok()).collect()
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// A single snapshot of the authorized deployment, its mirror and its tunnel. The
/// machine-wide alias is resolved anew for every request, never passed to the agent.
struct Target {
    plugin: String,
    tunnel: Option<Arc<Tunnel>>,
    static_version: Option<String>,
    mirror_skip: Vec<String>,
}

fn target(acct: &Acct, session: &str, plugin: &str) -> Option<Target> {
    let map = acct.rt.agents.lock().unwrap();
    let m = map.get(session)?;
    let inst = if plugin == plugins::COMFY_ALIAS {
        m.instances.values()
            .filter(|i| i.phase == Phase::Ready && plugins::valid_id(&i.plugin) && i.comfy_workflow().is_some())
            .min_by_key(|i| !i.mirror || i.static_version.is_none())?
    } else {
        m.instances.get(plugin).filter(|i| i.phase == Phase::Ready && plugins::valid_id(&i.plugin))?
    };
    // Independent plugins can still serve their mirror while the agent reconnects.
    if inst.shared_comfy() && !m.connected(inst) {
        return None;
    }
    Some(Target {
        plugin: inst.plugin.clone(),
        tunnel: m.tunnel.clone(),
        static_version: inst.static_version.clone().filter(|_| inst.mirror),
        mirror_skip: inst.mirror_skip.clone(),
    })
}

/// The plugin's name and why its service cannot answer on this machine now.
fn not_ready_parts(acct: &Acct, session: &str, plugin: &str) -> (String, String) {
    if plugin == plugins::COMFY_ALIAS {
        return ("ComfyUI".into(), "这台机器上暂时没有已就绪且已连接的共享 ComfyUI 插件".into());
    }
    let fallback = plugins::get(&acct.app, plugin).map(|i| i.name()).unwrap_or_else(|| plugin.to_string());
    let map = acct.rt.agents.lock().unwrap();
    let parts = match map.get(session).and_then(|m| m.instances.get(plugin)) {
        None => (fallback.clone(), format!("这台机器上还没有部署「{fallback}」：在「创作」页的「插件」里部署")),
        Some(i) => {
            let text = match i.phase {
                Phase::Deploying => format!("「{}」正在部署：{}", i.name, i.step),
                Phase::Failed => format!("「{}」部署失败：{}", i.name, last_line(i.error.as_deref())),
                Phase::Ready => format!("「{}」与面板的连接断开了，正在等待重连", i.name),
            };
            (i.name.clone(), text)
        }
    };
    parts
}

/// The words the not-ready page shows.
pub fn not_ready_text(acct: &Acct, session: &str, plugin: &str) -> String {
    not_ready_parts(acct, session, plugin).1
}

fn not_ready(acct: &Acct, session: &str, plugin: &str, path: &str, headers: &HeaderMap) -> Response {
    let (name, text) = not_ready_parts(acct, session, plugin);
    let wants_html = headers
        .get(header::ACCEPT)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|a| a.contains("text/html"))
        || path == "/"
        || path.starts_with("/?");
    if wants_html {
        let page = format!(
            "<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><meta http-equiv=\"refresh\" content=\"5\">\
             <title>{title}</title>\
             <script>try{{if(localStorage.getItem('cg-theme')==='dark')document.documentElement.setAttribute('data-theme','dark')}}catch(e){{}}</script>\
             <style>body{{font:16px/1.6 system-ui,sans-serif;max-width:640px;margin:15vh auto;padding:0 24px}}\
             a{{color:#5f27cd}}[data-theme=dark]{{color-scheme:dark;background:#16141c;color:#f1e9d6}}[data-theme=dark] a{{color:#b9a3ff}}\
             </style></head><body><h1>{title}</h1><p>{text}</p><p>这个页面每 5 秒自动刷新一次。<a href=\"/\">回到面板</a></p></body></html>",
            title = html_escape(&name),
            text = html_escape(&text),
        );
        return (StatusCode::SERVICE_UNAVAILABLE, [(header::CACHE_CONTROL, "no-store")], Html(page)).into_response();
    }
    (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": text }))).into_response()
}

/// Ends a proxied response; tells the agent to stop sending if the browser left early.
pub struct BodyStream {
    rx: UnboundedReceiverStream<Result<Bytes, io::Error>>,
    tunnel: Arc<Tunnel>,
    id: u32,
    finished: bool,
}

#[cfg(test)]
impl BodyStream {
    /// Drive the real response consumer from a test without a socket or a machine.
    pub(crate) fn for_test() -> (mpsc::UnboundedSender<io::Result<Bytes>>, Self) {
        let (tx, rx) = mpsc::unbounded_channel();
        let (tunnel, _) = tests::test_tunnel();
        (tx, Self { rx: UnboundedReceiverStream::new(rx), tunnel, id: 1, finished: false })
    }
}

impl Stream for BodyStream {
    type Item = Result<Bytes, io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let r = Pin::new(&mut self.rx).poll_next(cx);
        if let Poll::Ready(None) = r {
            self.finished = true;
        }
        r
    }
}

impl Drop for BodyStream {
    fn drop(&mut self) {
        if !self.finished {
            self.tunnel.cancel(self.id);
        }
    }
}

/// The head and the body stream of a plugin service's answer.
pub struct ServiceResponse {
    pub status: u16,
    /// As the agent sent them (Latin-1 text of the header bytes).
    pub headers: Vec<[String; 2]>,
    pub body: BodyStream,
}

pub enum ServiceError {
    /// The machine has no connected agent or the deployment is not ready: the text says why.
    NotReady(String),
    Failed(String),
    Timeout,
}

/// A request from the panel to a plugin's service on a machine, through the tunnel. Dropping
/// the response's body cancels the stream.
#[allow(clippy::too_many_arguments)]
pub async fn service_request(
    acct: &Acct,
    session: &str,
    plugin: &str,
    method: Method,
    path: &str,
    headers: Vec<[String; 2]>,
    body: Bytes,
    head_timeout: Duration,
) -> Result<ServiceResponse, ServiceError> {
    let Some(Target { tunnel: Some(tunnel), plugin: id, .. }) = target(acct, session, plugin) else {
        return Err(ServiceError::NotReady(not_ready_text(acct, session, plugin)));
    };
    request(tunnel, &id, method, path, headers, body, head_timeout).await
}

async fn request(
    tunnel: Arc<Tunnel>,
    plugin: &str,
    method: Method,
    path: &str,
    headers: Vec<[String; 2]>,
    body: Bytes,
    head_timeout: Duration,
) -> Result<ServiceResponse, ServiceError> {
    let (head_tx, head_rx) = oneshot::channel();
    let (body_tx, body_rx) = mpsc::unbounded_channel();
    let id = tunnel.open(StreamTx::Http { head: Some(head_tx), body: body_tx })
        .ok_or_else(|| ServiceError::Failed("与插件的连接断开了".into()))?;
    let head = json!({ "t": plugin, "m": method.as_str(), "p": path, "h": headers });
    // Own the stream before sending. A closed writer or a cancellation while
    // waiting for headers must also release its ID.
    let stream = BodyStream { rx: UnboundedReceiverStream::new(body_rx), tunnel, id, finished: false };
    if !stream.tunnel.send(T_HTTP_REQ, id, head.to_string().as_bytes())
        || !body.chunks(BODY_CHUNK).all(|chunk| stream.tunnel.send(T_HTTP_BODY, id, chunk))
        || !stream.tunnel.send(T_HTTP_END, id, &[])
    {
        return Err(ServiceError::Failed("与插件的连接断开了".into()));
    }
    let head = match tokio::time::timeout(head_timeout, head_rx).await {
        Ok(Ok(Ok(h))) => h,
        Ok(Ok(Err(e))) => return Err(ServiceError::Failed(format!("插件请求失败：{e}"))),
        Ok(Err(_)) => return Err(ServiceError::Failed("与插件的连接断开了".into())),
        Err(_) => return Err(ServiceError::Timeout),
    };
    Ok(ServiceResponse { status: head.status, headers: head.headers, body: stream })
}

/// A request to a plugin's page on a machine, through the tunnel (or from the mirror).
pub async fn proxy_http(
    acct: &Acct,
    session: &str,
    plugin: &str,
    method: Method,
    path: &str,
    headers: &HeaderMap,
    body: Bytes,
) -> Response {
    let Some(t) = target(acct, session, plugin) else {
        return not_ready(acct, session, plugin, path, headers);
    };
    let entry = is_page(path);
    let label = if entry { machine_tab_label(acct, session) } else { None };
    let comfy = entry && plugin == plugins::COMFY_ALIAS;
    let scripts = (label.is_some() || comfy).then_some(PageScripts { label: label.as_deref(), comfy });
    if let Some(r) = serve_static(&acct.app, &t.plugin, t.static_version.as_deref(), &t.mirror_skip, &method, path, scripts).await {
        return r;
    }
    let is_get = method == Method::GET;
    // Re-resolve after the mirror lookup: a participant might have stopped during disk I/O.
    let forwarded = forward_headers(headers, comfy && is_get);
    let head = match service_request(acct, session, plugin, method, path, forwarded, body, HEAD_TIMEOUT).await {
        Ok(r) => r,
        Err(ServiceError::NotReady(_)) => return not_ready(acct, session, plugin, path, headers),
        Err(ServiceError::Failed(e)) => {
            return (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response()
        }
        Err(ServiceError::Timeout) => {
            return (StatusCode::GATEWAY_TIMEOUT, Json(json!({ "error": "插件没有及时响应" }))).into_response()
        }
    };
    let ServiceResponse { status, headers: resp_headers, body: stream } = head;
    if let Some(s) = scripts.filter(|_| is_get && status == 200 && labelable(&resp_headers, comfy)) {
        return labelled_page(&resp_headers, stream, s).await;
    }
    let mut builder = Response::builder().status(StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY));
    // services may send even hashed build files as no-store, so every page load would fetch
    // them through the tunnel again; let the browser keep those
    let immutable = is_get && status == 200 && HASHED_ASSET.is_match(path);
    if immutable {
        builder = builder.header(header::CACHE_CONTROL, "private, max-age=31536000, immutable");
    }
    for [k, v] in &resp_headers {
        if hop_by_hop(k) || (immutable && k.eq_ignore_ascii_case("cache-control")) {
            continue;
        }
        let value = latin1(v).and_then(|b| HeaderValue::from_bytes(&b).ok());
        if let (Ok(name), Some(value)) = (HeaderName::from_bytes(k.as_bytes()), value) {
            builder = builder.header(name, value);
        }
    }
    builder
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

/// A page of at most this size is read whole to get its tab label.
const LABEL_PAGE_MAX: usize = 2 << 20;

/// Only plain HTML of a bounded size. A shared index can also be chunked; the reader
/// enforces the same limit even when the upstream server did not send a length.
fn labelable(headers: &[[String; 2]], comfy: bool) -> bool {
    let get = |name: &str| headers.iter().find(|[k, _]| k.eq_ignore_ascii_case(name)).map(|[_, v]| v.trim().to_ascii_lowercase());
    get("content-type").is_some_and(|t| t.starts_with("text/html"))
        && get("content-encoding").is_none_or(|e| e.is_empty() || e == "identity")
        && get("content-length").map_or(comfy, |n| n.parse::<usize>().is_ok_and(|n| n <= LABEL_PAGE_MAX))
}

/// The service supplied the page; use the same scripts as for the mirrored copy.
async fn labelled_page(resp_headers: &[[String; 2]], mut stream: BodyStream, scripts: PageScripts<'_>) -> Response {
    let mut page: Vec<u8> = Vec::new();
    while let Some(chunk) = stream.next().await {
        match chunk {
            Ok(bytes) if page.len() + bytes.len() <= LABEL_PAGE_MAX => page.extend_from_slice(&bytes),
            _ => return (StatusCode::BAD_GATEWAY, Json(json!({ "error": "读插件的页面失败" }))).into_response(),
        }
    }
    let page = with_tab_label(&page, scripts).unwrap_or(page);
    let mut builder = Response::builder().status(StatusCode::OK);
    if scripts.comfy {
        builder = builder.header(header::CACHE_CONTROL, "no-cache");
    }
    for [k, v] in resp_headers {
        // The length and validators of the original index no longer describe the page.
        if hop_by_hop(k) || k.eq_ignore_ascii_case("content-length")
            || (scripts.comfy && matches!(k.to_ascii_lowercase().as_str(), "etag" | "last-modified" | "cache-control"))
        {
            continue;
        }
        let value = latin1(v).and_then(|b| HeaderValue::from_bytes(&b).ok());
        if let (Ok(name), Some(value)) = (HeaderName::from_bytes(k.as_bytes()), value) {
            builder = builder.header(name, value);
        }
    }
    builder.body(Body::from(page)).unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

/// A WebSocket of a plugin's page (progress, previews...), bridged through the tunnel.
pub fn proxy_ws(acct: &Acct, session: &str, plugin: &str, path: String, ws: WebSocketUpgrade) -> Response {
    let Some(Target { tunnel: Some(t), plugin: id, .. }) = target(acct, session, plugin) else {
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": not_ready_text(acct, session, plugin) }))).into_response();
    };
    ws.max_message_size(64 << 20).on_upgrade(move |socket| bridge_ws(t, id, path, socket))
}

async fn bridge_ws(t: Arc<Tunnel>, plugin: String, path: String, socket: WebSocket) {
    let (ev_tx, mut ev_rx) = mpsc::unbounded_channel();
    let Some(id) = t.open(StreamTx::Ws(ev_tx)) else { return };
    t.send(T_WS_OPEN, id, json!({ "t": plugin, "p": path }).to_string().as_bytes());
    match tokio::time::timeout(Duration::from_secs(15), ev_rx.recv()).await {
        Ok(Some(WsEvt::Opened(Ok(())))) => {}
        _ => {
            t.cancel(id);
            return;
        }
    }
    let (mut sink, mut stream) = socket.split();
    let mut ping = tokio::time::interval(Duration::from_secs(25));
    ping.tick().await;
    loop {
        tokio::select! {
            m = stream.next() => match m {
                Some(Ok(Message::Text(s))) => {
                    t.send(T_WS_TEXT, id, s.as_bytes());
                }
                Some(Ok(Message::Binary(b))) => {
                    t.send(T_WS_BIN, id, &b);
                }
                Some(Ok(Message::Ping(_))) | Some(Ok(Message::Pong(_))) => {}
                _ => break,
            },
            e = ev_rx.recv() => match e {
                Some(WsEvt::Text(s)) => {
                    if sink.send(Message::Text(s)).await.is_err() {
                        break;
                    }
                }
                Some(WsEvt::Binary(b)) => {
                    if sink.send(Message::Binary(b)).await.is_err() {
                        break;
                    }
                }
                Some(WsEvt::Opened(_)) => {}
                Some(WsEvt::Close) | None => break,
            },
            _ = ping.tick() => {
                if sink.send(Message::Ping(Vec::new())).await.is_err() {
                    break;
                }
            }
        }
    }
    if t.streams.lock().unwrap().as_mut().and_then(|m| m.remove(&id)).is_some() {
        t.send(T_WS_CLOSE, id, &[]);
    }
    let _ = sink.close().await;
}

/// A GET answered by the agent itself (target `_agent`): the body, when it answered 2xx.
async fn agent_get(t: &Arc<Tunnel>, path: &str) -> Result<Vec<u8>, String> {
    let mut response = request(t.clone(), "_agent", Method::GET, path, vec![], Bytes::new(), Duration::from_secs(10))
        .await
        .map_err(|e| match e {
            ServiceError::Failed(msg) | ServiceError::NotReady(msg) => msg,
            ServiceError::Timeout => "代理程序没有及时响应".to_string(),
        })?;
    let mut out = Vec::new();
    let collect = async {
        while let Some(chunk) = response.body.next().await {
            out.extend_from_slice(&chunk.map_err(|e| e.to_string())?);
            if out.len() > 4 << 20 {
                return Err("日志太长".to_string());
            }
        }
        Ok::<_, String>(())
    };
    tokio::time::timeout(Duration::from_secs(15), collect).await.map_err(|_| "代理程序没有及时响应")??;
    if !(200..300).contains(&response.status) {
        return Err(format!("HTTP {}", response.status));
    }
    Ok(out)
}

/// The tails of a deployment's logs on the machine, when its agent is connected.
pub async fn machine_logs(acct: &Acct, session: &str, plugin: &str) -> Option<Value> {
    let tunnel = acct.rt.agents.lock().unwrap().get(session).and_then(|m| m.tunnel.clone())?;
    let path = |file: &str| format!("/log?plugin={plugin}&file={file}&lines=200");
    let (p_setup, p_service, p_background) = (path("setup"), path("service"), path("background"));
    let (setup, service, background) = tokio::join!(
        agent_get(&tunnel, &p_setup),
        agent_get(&tunnel, &p_service),
        agent_get(&tunnel, &p_background),
    );
    let text = |r: Result<Vec<u8>, String>| match r {
        Ok(b) => String::from_utf8_lossy(&b).into_owned(),
        Err(e) => format!("（读取失败：{e}）"),
    };
    Some(json!({ "setup": text(setup), "service": text(service), "background": text(background) }))
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::agent::mirror::tab_label;
    use chrono::{FixedOffset, TimeZone, Utc};

    pub(in crate::agent) fn test_tunnel() -> (Arc<Tunnel>, mpsc::UnboundedReceiver<Message>) {
        test_tunnel_with_hash("")
    }

    pub(in crate::agent) fn test_tunnel_with_hash(hash: &str) -> (Arc<Tunnel>, mpsc::UnboundedReceiver<Message>) {
        let (tx, rx) = mpsc::unbounded_channel();
        let tunnel = Arc::new(Tunnel {
            hash: hash.into(), tx, streams: Mutex::new(Some(HashMap::new())), next: AtomicU32::new(1),
        });
        (tunnel, rx)
    }

    fn frames(rx: &mut mpsc::UnboundedReceiver<Message>) -> Vec<u8> {
        let mut kinds = Vec::new();
        while let Ok(Message::Binary(b)) = rx.try_recv() {
            assert_eq!(&b[1..5], &1_u32.to_be_bytes());
            kinds.push(b[0]);
        }
        kinds
    }

    #[tokio::test]
    async fn dropping_a_pending_request_and_timing_out_cancel_exactly_once() {
        for timeout in [false, true] {
            let (t, mut rx) = test_tunnel();
            let wait = if timeout { Duration::ZERO } else { Duration::from_secs(60) };
            let mut call = Box::pin(request(t.clone(), "chat", Method::GET, "/props", vec![], Bytes::new(), wait));
            if timeout {
                assert!(matches!(call.await, Err(ServiceError::Timeout)));
            } else {
                assert!(futures_util::poll!(&mut call).is_pending());
                drop(call);
            }
            assert!(t.streams.lock().unwrap().as_ref().unwrap().is_empty());
            assert_eq!(frames(&mut rx), [T_HTTP_REQ, T_HTTP_END, T_CANCEL]);
        }
    }

    #[tokio::test]
    async fn a_disconnect_during_the_body_is_not_a_clean_end() {
        let (t, mut rx) = test_tunnel();
        let mut call = Box::pin(request(t.clone(), "chat", Method::GET, "/props", vec![], Bytes::new(), HEAD_TIMEOUT));
        assert!(futures_util::poll!(&mut call).is_pending());
        let mut head = vec![R_HEAD, 0, 0, 0, 1];
        head.extend_from_slice(br#"{"s":200,"h":[]}"#);
        let _ = t.dispatch(&head);
        let Ok(mut response) = call.await else { panic!("response head missing") };
        let _ = t.dispatch(&[R_BODY, 0, 0, 0, 1, b'x']);
        t.close_all();
        assert_eq!(response.body.next().await.unwrap().unwrap().as_ref(), b"x");
        assert_eq!(response.body.next().await.unwrap().unwrap_err().kind(), io::ErrorKind::UnexpectedEof);
        assert!(response.body.next().await.is_none());
        let retry = request(t.clone(), "chat", Method::GET, "/props", vec![], Bytes::new(), Duration::ZERO).await;
        assert!(matches!(retry, Err(ServiceError::Failed(_))));
        assert_eq!(frames(&mut rx), [T_HTTP_REQ, T_HTTP_END]);
    }

    #[tokio::test]
    async fn the_comfy_alias_switches_real_targets_and_injects_only_the_shared_index() {
        use crate::{agent::restore_entry, state::AppState};
        let dir = std::env::temp_dir().join(format!("cg-comfy-proxy-{}", crate::auth::random_token(12)));
        let folder = dir.join("plugin-static/art/v1");
        std::fs::create_dir_all(&folder).unwrap();
        let html = "<html><head><title>ComfyUI</title></head><body></body></html>";
        std::fs::write(folder.join("index.html"), html).unwrap();
        let app = AppState::new(dir.clone(), Default::default(), String::new(), String::new());
        let acct = app.default_acct();
        let saved = json!({"session":"gpu", "token_hash":"fixture", "instances":[
            {"plugin":"art", "nonce":"a", "ready":true, "mirror":true, "static_version":"v1",
             "config":{"runtime":"comfyui", "workflow":"a.json"}},
            {"plugin":"another", "nonce":"b", "ready":true, "config":{"runtime":"comfyui", "workflow":"b.json"}},
            {"plugin":"pending", "nonce":"c", "config":{"runtime":"comfyui", "workflow":"c.json"}},
            {"plugin":"_agent", "nonce":"invalid", "ready":true, "config":{"runtime":"comfyui", "workflow":"c.json"}},
            {"plugin":"malformed", "nonce":"invalid", "ready":true, "config":{"runtime":"comfyui"}},
            {"plugin":"legacy", "nonce":"old", "ready":true, "config":{"start":"run"}}
        ]});
        restore_entry(&acct, serde_json::from_value(saved).unwrap());
        let (tunnel, mut rx) = test_tunnel();
        let get = |id: &str| target(&acct, "gpu", id);
        assert!(get("_comfy").is_none());
        acct.rt.agents.lock().unwrap().get_mut("gpu").unwrap().tunnel = Some(tunnel.clone());
        assert!(get("_comfy").is_none());
        acct.rt.agents.lock().unwrap().get_mut("gpu").unwrap().comfy_runtime = true;
        assert_eq!(get("_comfy").unwrap().plugin, "art");
        assert_eq!(get("another").unwrap().plugin, "another");
        assert!(get("pending").is_none());
        assert!(get("malformed").is_none());
        assert!(get("_agent").is_none());
        assert!(target(&acct, "elsewhere", "_comfy").is_none());

        let mut headers = HeaderMap::new();
        headers.insert(header::ACCEPT_ENCODING, HeaderValue::from_static("gzip"));
        headers.insert(header::IF_NONE_MATCH, HeaderValue::from_static("old"));
        headers.insert(header::COOKIE, HeaderValue::from_static("private"));
        let page = |id: &'static str| proxy_http(&acct, "gpu", id, Method::GET, "/", &headers, Bytes::new());
        let body = |r: Response| axum::body::to_bytes(r.into_body(), LABEL_PAGE_MAX);
        let separate = body(page("art").await).await.unwrap();
        assert_eq!(separate.as_ref(), html.as_bytes());
        let mirrored = body(page("_comfy").await).await.unwrap();
        assert!(std::str::from_utf8(&mirrored).unwrap().contains("<script type=\"module\">"));
        assert!(rx.try_recv().is_err());

        acct.rt.agents.lock().unwrap().get_mut("gpu").unwrap().instances.remove("art");
        assert!(get("art").is_none());
        let mut call = Box::pin(page("_comfy"));
        assert!(futures_util::poll!(&mut call).is_pending());
        let Message::Binary(b) = rx.try_recv().unwrap() else { panic!("missing request") };
        let sent: Value = serde_json::from_slice(&b[5..]).unwrap();
        assert_eq!(sent["t"], "another");
        assert_eq!(sent["h"], json!([["accept-encoding", "identity"]]));
        let mut head = vec![R_HEAD, 0, 0, 0, 1];
        head.extend_from_slice(br#"{"s":200,"h":[["content-type","text/html"],["etag","old"]]}"#);
        let _ = tunnel.dispatch(&head);
        let mut chunk = vec![R_BODY, 0, 0, 0, 1];
        chunk.extend_from_slice(html.as_bytes());
        let _ = tunnel.dispatch(&chunk);
        let _ = tunnel.dispatch(&[R_END, 0, 0, 0, 1]);
        let proxied = call.await;
        assert!(!proxied.headers().contains_key(header::ETAG));
        assert_eq!(body(proxied).await.unwrap(), mirrored);
        acct.rt.agents.lock().unwrap().get_mut("gpu").unwrap().instances.remove("another");
        assert_eq!(page("_comfy").await.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert!(get("legacy").is_some());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_tab_label_says_the_gpu_and_when_it_was_grabbed() {
        let zone = FixedOffset::east_opt(8 * 3600).unwrap();
        // 2026-12-13 11:11:56 UTC is 19:11 at UTC+8
        let since = Utc.with_ymd_and_hms(2026, 12, 13, 11, 11, 56).unwrap().timestamp_millis();
        assert_eq!(tab_label("GPU L4", since, zone), "L4 12-13 19:11");
        assert_eq!(tab_label("GPU T4（高内存）", since, zone), "T4 12-13 19:11");
        assert_eq!(tab_label("TPU v5e1", since, zone), "v5e1 12-13 19:11");
        assert_eq!(tab_label("CPU", since, zone), "CPU 12-13 19:11");
        assert!(is_page("/") && is_page("/?x=1") && is_page("/index.html"));
        assert!(!is_page("/api/prompt") && !is_page("/assets/index-abc12345.js") && !is_page("/user.css"));
    }

    #[test]
    fn the_label_goes_into_the_page_before_its_head_ends() {
        let page = "<!DOCTYPE html><html><HEAD><title>ComfyUI</title></HEAD><body>界面</body></html>";
        let with_tab_label = |html: &[u8], label: &str| super::with_tab_label(html, PageScripts { label: Some(label), comfy: false });
        let out = String::from_utf8(with_tab_label(page.as_bytes(), "L4 12-13 19:11").unwrap()).unwrap();
        let script = out.find("<script>").unwrap();
        assert!(out.find("</title>").unwrap() < script && script < out.find("</HEAD>").unwrap());
        assert!(out.contains(r#"const p="L4 12-13 19:11 · ";"#));
        assert!(out.contains("document.title=p+document.title"));
        // the rest is as it was
        let end = out.find("</script>").unwrap() + "</script>".len();
        assert_eq!(format!("{}{}", &out[..script], &out[end..]), page);
        // a label cannot end the script, a page without a head or not in UTF-8 stays as it is
        let odd = String::from_utf8(with_tab_label(page.as_bytes(), "</script><b>").unwrap()).unwrap();
        assert_eq!(odd.matches("</script>").count(), 1);
        assert!(with_tab_label(b"<p>no head</p>", "L4").is_none());
        assert!(with_tab_label(&[0xff, 0xfe, b'<'], "L4").is_none());
    }

    #[test]
    fn only_a_plain_small_html_answer_gets_the_label() {
        let h = |pairs: &[(&str, &str)]| -> Vec<[String; 2]> { pairs.iter().map(|(k, v)| [k.to_string(), v.to_string()]).collect() };
        assert!(labelable(&h(&[("Content-Type", "text/html; charset=utf-8"), ("Content-Length", "1024")]), false));
        assert!(labelable(&h(&[("content-type", "TEXT/HTML"), ("content-length", "10"), ("content-encoding", "identity")]), true));
        for comfy in [false, true] {
            assert!(!labelable(&h(&[("Content-Type", "text/html"), ("Content-Length", "1024"), ("Content-Encoding", "gzip")]), comfy));
            assert_eq!(labelable(&h(&[("Content-Type", "text/html")]), comfy), comfy);
            assert!(!labelable(&h(&[("Content-Type", "text/html"), ("Content-Length", "99999999")]), comfy));
            assert!(!labelable(&h(&[("Content-Type", "application/json"), ("Content-Length", "10")]), comfy));
        }
    }
}
