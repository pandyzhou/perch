//! Machine agents: one generic agent per held machine runs the plugins deployed there.
//!
//! The panel starts `agent.py` on the machine through `colab exec`; it connects back over a
//! WebSocket that carries the tunnel (requests to the plugins' services and their own
//! WebSockets) and control messages. The panel says which deployments the machine should run
//! (`want`), the agent reports their progress (`/api/agent/status`) and keeps the plugins'
//! sync folders in step with the panel. Each plugin's service is served at
//! `/p/<account>/<session>/<plugin>/` behind the panel login, never reachable from the
//! internet.

use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    io,
    path::{Path, PathBuf},
    pin::Pin,
    sync::{
        atomic::{AtomicU32, AtomicU64, Ordering},
        Arc, LazyLock, Mutex,
    },
    task::{Context, Poll},
    time::Duration,
};

use axum::{
    body::{Body, Bytes},
    extract::ws::{Message, WebSocket},
    http::{header, HeaderMap, HeaderName, HeaderValue, Method, StatusCode},
    response::{Html, IntoResponse, Response},
    Json,
};
use chrono::{FixedOffset, TimeZone, Utc};
use futures_util::{SinkExt, Stream, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tokio::sync::{mpsc, oneshot};
use tokio_stream::wrappers::UnboundedReceiverStream;

use crate::{
    auth, colab, library, plugins,
    state::{now_ms, AccountRt, Acct, AppState},
};

const AGENT_PY: &str = include_str!("agent.py");
const CG_PY: &str = include_str!("cg.py");

/// The first 12 hex digits of sha256(agent.py + cg.py): an agent that says another version
/// in its `hello` is outdated.
pub static AGENT_VERSION: LazyLock<String> = LazyLock::new(|| {
    let mut both = String::with_capacity(AGENT_PY.len() + CG_PY.len());
    both.push_str(AGENT_PY);
    both.push_str(CG_PY);
    auth::sha256_hex(both.as_bytes())[..12].to_string()
});

const LOG_LINES: usize = 200;
const VIEW_LOG_LINES: usize = 40;
const BODY_CHUNK: usize = 256 * 1024;
/// Under the reverse proxy's 60 s read timeout.
const HEAD_TIMEOUT: Duration = Duration::from_secs(55);

const STEP_WAIT: &str = "等待代理程序";
const STEP_RUNNING: &str = "运行中";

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

// ---------- state ----------

#[derive(Clone, Copy, Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Deploying,
    Ready,
    Failed,
}

/// One plugin deployed on a machine. A stopped one is removed.
pub struct Instance {
    pub plugin: String,
    pub name: String,
    pub variant: String,
    pub variant_name: String,
    pub vram_gb: f64,
    pub nonce: String,
    pub phase: Phase,
    pub step: String,
    pub progress: Option<f64>,
    pub error: Option<String>,
    pub started_at: i64,
    pub ready_at: Option<i64>,
    pub log: VecDeque<(i64, String)>,
    /// Signature of the package deployed.
    pub package: String,
    /// Its machine part (no page, no build file); empty for deployments made before it was
    /// recorded, which compare the whole package instead.
    pub machine_sig: String,
    /// Version of the service's static files mirrored on the panel.
    pub static_version: Option<String>,
    /// Where the plugin's own page starts, when it has one.
    pub web_path: Option<String>,
    pub mirror: bool,
    pub mirror_skip: Vec<String>,
    /// The deployment as resolved, without secrets (`plugins::wire` adds them when sending).
    frozen: Value,
    tokens: Vec<String>,
    secrets: Vec<String>,
    /// "Ready" (or "failed") was announced for this deployment.
    notified: bool,
    /// Files this deployment's `outputs` syncs have sent: "<sync>/<machine path>" -> the
    /// path kept on the panel.
    sent: HashMap<String, String>,
}

/// The agent of one held machine and the plugins deployed there.
#[derive(Default)]
pub struct MachineAgent {
    /// The machine token, while the panel knows it (not after a restart of the panel).
    token: Option<String>,
    token_hash: Option<String>,
    /// The token of the agent being replaced: still accepted until the new agent says hello.
    old_hash: Option<String>,
    /// The `colab exec` that starts the agent is running.
    installing: bool,
    /// The version the agent said in its hello.
    version: Option<String>,
    tunnel: Option<Arc<Tunnel>>,
    /// Plugin id -> its deployment.
    instances: BTreeMap<String, Instance>,
}

fn push_into(log: &mut VecDeque<(i64, String)>, line: String) {
    log.push_back((now_ms(), line));
    while log.len() > LOG_LINES {
        log.pop_front();
    }
}

fn push_line(i: &mut Instance, line: String) {
    push_into(&mut i.log, line);
}

fn last_line(text: Option<&str>) -> String {
    text.unwrap_or("").lines().map(str::trim).rfind(|l| !l.is_empty()).unwrap_or("").chars().take(200).collect()
}

// ---------- kept in runtime.json ----------

/// A machine's agent and deployments, kept so the agent is accepted after a panel restart.
#[derive(Serialize, Deserialize, Clone)]
pub struct AgentPersist {
    pub session: String,
    pub token_hash: String,
    #[serde(default)]
    pub instances: Vec<InstancePersist>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct InstancePersist {
    pub plugin: String,
    #[serde(default)]
    pub variant: String,
    pub nonce: String,
    #[serde(default)]
    pub ready: bool,
    #[serde(default)]
    pub started_at: i64,
    #[serde(default)]
    pub static_version: Option<String>,
    // what showing the deployment and sending it again needs
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub variant_name: String,
    #[serde(default)]
    pub vram_gb: f64,
    #[serde(default)]
    pub package: String,
    #[serde(default)]
    pub machine_sig: String,
    #[serde(default)]
    pub ready_at: Option<i64>,
    /// The error of a failed deployment.
    #[serde(default)]
    pub failed: Option<String>,
    #[serde(default)]
    pub web_path: Option<String>,
    #[serde(default)]
    pub mirror: bool,
    #[serde(default)]
    pub mirror_skip: Vec<String>,
    #[serde(default)]
    pub config: Value,
    #[serde(default)]
    pub tokens: Vec<String>,
    #[serde(default)]
    pub secrets: Vec<String>,
}

pub fn persist_entries(rt: &AccountRt) -> Vec<AgentPersist> {
    let map = rt.agents.lock().unwrap();
    map.iter()
        .filter_map(|(session, m)| {
            Some(AgentPersist {
                session: session.clone(),
                token_hash: m.token_hash.clone()?,
                instances: m
                    .instances
                    .values()
                    .map(|i| InstancePersist {
                        plugin: i.plugin.clone(),
                        variant: i.variant.clone(),
                        nonce: i.nonce.clone(),
                        ready: i.phase == Phase::Ready,
                        started_at: i.started_at,
                        static_version: i.static_version.clone(),
                        name: i.name.clone(),
                        variant_name: i.variant_name.clone(),
                        vram_gb: i.vram_gb,
                        package: i.package.clone(),
                        machine_sig: i.machine_sig.clone(),
                        ready_at: i.ready_at,
                        failed: (i.phase == Phase::Failed).then(|| i.error.clone().unwrap_or_default()),
                        web_path: i.web_path.clone(),
                        mirror: i.mirror,
                        mirror_skip: i.mirror_skip.clone(),
                        config: i.frozen.clone(),
                        tokens: i.tokens.clone(),
                        secrets: i.secrets.clone(),
                    })
                    .collect(),
            })
        })
        .collect()
}

pub fn restore_entry(acct: &Acct, p: AgentPersist) {
    let mut map = acct.rt.agents.lock().unwrap();
    let m = map.entry(p.session).or_default();
    m.token_hash = Some(p.token_hash);
    for ip in p.instances {
        let (phase, step, error) = match (&ip.failed, ip.ready) {
            (Some(e), _) => (Phase::Failed, "部署失败".to_string(), Some(e.clone())),
            (None, true) => (Phase::Ready, "等待代理程序重新连上面板".to_string(), None),
            (None, false) => (Phase::Deploying, "部署中（面板重启过，等待代理程序上报）".to_string(), None),
        };
        let mut log = VecDeque::new();
        push_into(&mut log, "面板重启过，部署记录已恢复".into());
        let name = if ip.name.is_empty() { ip.plugin.clone() } else { ip.name };
        m.instances.insert(
            ip.plugin.clone(),
            Instance {
                plugin: ip.plugin,
                name,
                variant: ip.variant,
                variant_name: ip.variant_name,
                vram_gb: ip.vram_gb,
                nonce: ip.nonce,
                phase,
                step,
                progress: None,
                error,
                started_at: ip.started_at,
                ready_at: if phase == Phase::Ready { ip.ready_at.or(Some(now_ms())) } else { ip.ready_at },
                log,
                package: ip.package,
                machine_sig: ip.machine_sig,
                static_version: ip.static_version,
                web_path: ip.web_path,
                mirror: ip.mirror,
                mirror_skip: ip.mirror_skip,
                frozen: ip.config,
                tokens: ip.tokens,
                secrets: ip.secrets,
                notified: phase != Phase::Deploying,
                sent: HashMap::new(),
            },
        );
    }
}

// ---------- what the page shows ----------

#[derive(Serialize)]
pub struct InstanceView {
    pub plugin: String,
    pub name: String,
    pub variant: String,
    pub variant_name: String,
    pub vram_gb: f64,
    pub phase: Phase,
    pub step: String,
    pub progress: Option<f64>,
    pub error: Option<String>,
    pub started_at: i64,
    pub ready_at: Option<i64>,
    /// The machine's agent is connected.
    pub connected: bool,
    /// The plugin's files differ from the package deployed in what the machine uses (edits of
    /// the page or its build file alone do not count, decision D3).
    pub changed: bool,
    /// The plugin's settings now differ from the ones deployed (they apply at the next
    /// deployment).
    pub settings_changed: bool,
    /// The plugin's own page, when it has one.
    pub url: Option<String>,
    /// The last lines of the deployment's log: [ms, line].
    pub log: Vec<(i64, String)>,
    /// The deployment's environment as the generated page sees it (build.js `ctx.machine.env`,
    /// docs/architecture.md): machine.env plus the variant's env, as deployed.
    pub env: BTreeMap<String, String>,
}

#[derive(Serialize, Default)]
pub struct AgentView {
    pub connected: bool,
    pub installing: bool,
    pub version: Option<String>,
    pub outdated: bool,
}

#[derive(Serialize)]
pub struct MachineView {
    pub account: String,
    pub session: String,
    pub label: String,
    pub vram_gb: Option<f64>,
    /// "probe", "table" or null.
    pub vram_source: Option<&'static str>,
    pub agent: AgentView,
    pub instances: Vec<InstanceView>,
    /// For each deployable plugin with variants: the variant a deployment picks here.
    pub auto_variants: BTreeMap<String, String>,
}

/// Where the panel serves a plugin's page on a machine.
pub fn page_url(account: &str, session: &str, plugin: &str, path: &str) -> String {
    format!("/p/{account}/{session}/{plugin}{path}")
}

/// Names the page never gets, even if a deployment's stored env had them (it does not: tokens
/// are added only when the deployment is sent, `plugins::wire`).
const HIDDEN_ENV: [&str; 2] = ["HF_TOKEN", "CIVITAI_TOKEN"];

/// A deployment's env for the page: what the plugin itself set (machine.env and the variant's
/// env). The panel's CG_* names (GPU, VRAM, settings) are left out, and so are tokens.
fn page_env(frozen: &Value) -> BTreeMap<String, String> {
    let Some(env) = frozen.get("env").and_then(Value::as_object) else { return BTreeMap::new() };
    env.iter()
        .filter(|(k, _)| !k.starts_with("CG_") && !HIDDEN_ENV.contains(&k.as_str()))
        .map(|(k, v)| (k.clone(), v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string())))
        .collect()
}

/// True when any setting the plugin has now differs from the deployed one (a key the
/// deployment lacks counts as different; keys only the deployment has do not).
fn settings_differ(now: &Map<String, Value>, deployed: &Map<String, Value>) -> bool {
    now.iter().any(|(k, v)| deployed.get(k) != Some(v))
}

/// The settings of every installed plugin now, taken before any lock of the agents is held.
fn settings_by_plugin(app: &AppState, sigs: &HashMap<String, plugins::Sigs>) -> HashMap<String, Map<String, Value>> {
    sigs.keys().filter_map(|id| plugins::settings_now(app, id).map(|s| (id.clone(), s))).collect()
}

/// The settings a deployment was made with, without secrets.
fn deployed_settings(frozen: &Value) -> Map<String, Value> {
    frozen.get("settings").and_then(Value::as_object).cloned().unwrap_or_default()
}

/// Whether a plugin changed for machines since a deployment with these signatures was made. One
/// recorded while README.md still counted carries the machine signature as it was computed then;
/// one from before there was a machine signature compares the whole package.
fn deployment_changed(now: &plugins::Sigs, package: &str, machine_sig: &str) -> bool {
    if machine_sig.is_empty() {
        now.package != package
    } else {
        now.machine != machine_sig && now.machine_before != machine_sig
    }
}

fn instance_view(
    account: &str,
    session: &str,
    i: &Instance,
    connected: bool,
    sigs: &HashMap<String, plugins::Sigs>,
    now_settings: &HashMap<String, Map<String, Value>>,
) -> InstanceView {
    let settings_changed = sigs.contains_key(&i.plugin)
        && now_settings.get(&i.plugin).is_some_and(|now| settings_differ(now, &deployed_settings(&i.frozen)));
    let skip = i.log.len().saturating_sub(VIEW_LOG_LINES);
    let changed = sigs.get(&i.plugin).is_some_and(|s| deployment_changed(s, &i.package, &i.machine_sig));
    InstanceView {
        plugin: i.plugin.clone(),
        name: i.name.clone(),
        variant: i.variant.clone(),
        variant_name: i.variant_name.clone(),
        vram_gb: i.vram_gb,
        phase: i.phase,
        step: i.step.clone(),
        progress: i.progress,
        error: i.error.clone(),
        started_at: i.started_at,
        ready_at: i.ready_at,
        connected,
        changed,
        settings_changed,
        url: i.web_path.as_deref().map(|p| page_url(account, session, &i.plugin, p)),
        log: i.log.iter().skip(skip).cloned().collect(),
        env: page_env(&i.frozen),
    }
}

fn agent_view(m: &MachineAgent) -> AgentView {
    AgentView {
        connected: m.tunnel.is_some(),
        installing: m.installing,
        version: m.version.clone(),
        outdated: m.version.as_deref().is_some_and(|v| v != AGENT_VERSION.as_str()),
    }
}

/// GPU memory of a machine: what its probe reports, else a table by model.
fn machine_vram(acct: &Acct, session: &str, label: &str) -> (Option<f64>, Option<&'static str>) {
    let probed = acct
        .rt
        .probe
        .lock()
        .unwrap()
        .get(session)
        .and_then(|p| p.history.back())
        .and_then(|s| s.gpus.first())
        .and_then(|g| g.mem_total);
    if let Some(mib) = probed.filter(|m| *m > 0.0) {
        return (Some((mib / 1024.0 * 10.0).round() / 10.0), Some("probe"));
    }
    for (model, gb) in [("T4", 15.0), ("L4", 22.5), ("V100", 16.0), ("A100", 40.0), ("H100", 80.0), ("G4", 96.0)] {
        if label.contains(model) {
            return (Some(gb), Some("table"));
        }
    }
    (None, None)
}

/// Every held machine of every account, with its agent and deployments.
pub fn machines(app: &AppState) -> Vec<MachineView> {
    let sigs = plugins::signatures(app);
    let deployable = plugins::deployable(app);
    let now_settings = settings_by_plugin(app, &sigs);
    let mut out = Vec::new();
    for acct in app.all_accts() {
        for held in acct.status().machines {
            let (vram, source) = machine_vram(&acct, &held.name, &held.label);
            let auto_variants: BTreeMap<String, String> = deployable
                .iter()
                .filter_map(|i| {
                    let m = i.valid()?;
                    let v = plugins::auto_variant(m, &held.label, vram)?;
                    Some((i.id.clone(), v.id.clone()))
                })
                .collect();
            let (agent, instances): (AgentView, Vec<InstanceView>) = {
                let map = acct.rt.agents.lock().unwrap();
                match map.get(&held.name) {
                    Some(m) => (
                        agent_view(m),
                        m.instances
                            .values()
                            .map(|i| instance_view(acct.id(), &held.name, i, m.tunnel.is_some(), &sigs, &now_settings))
                            .collect(),
                    ),
                    None => (AgentView::default(), Vec::new()),
                }
            };
            out.push(MachineView {
                account: acct.id().to_string(),
                session: held.name.clone(),
                label: held.label.clone(),
                vram_gb: vram,
                vram_source: source,
                agent,
                instances,
                auto_variants,
            });
        }
    }
    out
}

/// A deployment that can answer requests now.
pub struct ReadyInstance {
    pub account: String,
    pub session: String,
    pub label: String,
    pub plugin: String,
    pub nonce: String,
    pub ready_at: i64,
    /// The settings the deployment was made with, without secrets.
    pub settings: Map<String, Value>,
}

/// Whether a deployment is one `ready_instances` lists: ready, its agent connected, and the
/// plugin the one asked for (when one was).
fn is_serving(phase: Phase, connected: bool, plugin: &str, wanted: Option<&str>) -> bool {
    phase == Phase::Ready && connected && (wanted.is_none() || wanted == Some(plugin))
}

/// The deployments in phase ready whose agent is connected, of every account.
pub fn ready_instances(app: &AppState, plugin: Option<&str>) -> Vec<ReadyInstance> {
    let mut out = Vec::new();
    for acct in app.all_accts() {
        let held = acct.status().machines;
        let map = acct.rt.agents.lock().unwrap();
        for h in held {
            let Some(m) = map.get(&h.name) else { continue };
            for i in m.instances.values() {
                if !is_serving(i.phase, m.tunnel.is_some(), &i.plugin, plugin) {
                    continue;
                }
                out.push(ReadyInstance {
                    account: acct.id().to_string(),
                    session: h.name.clone(),
                    label: h.label.clone(),
                    plugin: i.plugin.clone(),
                    nonce: i.nonce.clone(),
                    ready_at: i.ready_at.unwrap_or(i.started_at),
                    settings: deployed_settings(&i.frozen),
                });
            }
        }
    }
    out
}

fn push_instance(acct: &Acct, session: &str, plugin: &str) {
    let sigs = plugins::signatures(&acct.app);
    let now_settings = settings_by_plugin(&acct.app, &sigs);
    let state = {
        let map = acct.rt.agents.lock().unwrap();
        map.get(session).and_then(|m| {
            m.instances
                .get(plugin)
                .map(|i| instance_view(acct.id(), session, i, m.tunnel.is_some(), &sigs, &now_settings))
        })
    };
    let payload = json!({ "account": acct.id(), "session": session, "plugin": plugin, "state": state });
    let _ = acct.app.events.send(("instance".into(), payload.to_string()));
}

/// An instance event for every instance of a machine (their `connected` flag follows the agent).
fn push_all_instances(acct: &Acct, session: &str) {
    let plugins: Vec<String> = acct
        .rt
        .agents
        .lock()
        .unwrap()
        .get(session)
        .map(|m| m.instances.keys().cloned().collect())
        .unwrap_or_default();
    for plugin in &plugins {
        push_instance(acct, session, plugin);
    }
}

/// An instance event for every deployment of a plugin, on any machine (its `changed` flag
/// depends on the plugin's files).
pub fn push_plugin_instances(app: &AppState, plugin: &str) {
    for acct in app.all_accts() {
        let sessions: Vec<String> = acct
            .rt
            .agents
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, m)| m.instances.contains_key(plugin))
            .map(|(s, _)| s.clone())
            .collect();
        for session in &sessions {
            push_instance(&acct, session, plugin);
        }
    }
}

fn push_agent(acct: &Acct, session: &str) {
    let view = acct.rt.agents.lock().unwrap().get(session).map(agent_view);
    let payload = json!({ "account": acct.id(), "session": session, "agent": view });
    let _ = acct.app.events.send(("agent".into(), payload.to_string()));
}

/// The full kept log of a deployment (200 lines).
pub fn panel_log(acct: &Acct, session: &str, plugin: &str) -> Vec<(i64, String)> {
    let map = acct.rt.agents.lock().unwrap();
    map.get(session).and_then(|m| m.instances.get(plugin)).map(|i| i.log.iter().cloned().collect()).unwrap_or_default()
}

/// Whether a plugin is deployed on any machine (in any phase).
pub fn running_anywhere(app: &AppState, plugin: &str) -> bool {
    app.all_accts().iter().any(|a| a.rt.agents.lock().unwrap().values().any(|m| m.instances.contains_key(plugin)))
}

// ---------- deploy, stop, the agent ----------

fn public_base(app: &AppState) -> Result<String, String> {
    let base = app.probe_config().public_url.trim().trim_end_matches('/').to_string();
    if base.is_empty() {
        return Err("还不知道面板的公网地址：用域名打开一次面板即可自动设置".into());
    }
    Ok(base)
}

enum Reach {
    /// The agent is connected and up to date: send it `want`.
    Want,
    /// The agent is being started: it gets `want` once it connects.
    Wait,
    /// Start (or update) the agent.
    Start,
}

/// Deploy a plugin on a held machine (a redeploy when it runs there already).
pub fn deploy(acct: &Acct, session: &str, plugin: &str, variant: Option<&str>) -> Result<String, String> {
    let held = acct.status().machine(session).cloned().ok_or_else(|| format!("这个账号没有持有机器 {session}"))?;
    let installed = plugins::get(&acct.app, plugin).ok_or("这个插件没有安装")?;
    let (vram, _) = machine_vram(acct, session, &held.label);
    let nonce = auth::random_token(16).to_lowercase();
    let plan = plugins::plan(&acct.app, &installed, variant, &held.label, vram, &nonce)?;
    public_base(&acct.app)?;
    let line = if plan.variant_name.is_empty() {
        format!("开始部署「{}」", plan.name)
    } else {
        format!("开始部署「{}」（{}）", plan.name, plan.variant_name)
    };
    let name = plan.name.clone();
    let reach = {
        let mut map = acct.rt.agents.lock().unwrap();
        let m = map.entry(session.to_string()).or_default();
        let mut log = m.instances.remove(plugin).map(|old| old.log).unwrap_or_default();
        push_into(&mut log, line.clone());
        m.instances.insert(
            plugin.to_string(),
            Instance {
                plugin: plugin.to_string(),
                name: plan.name,
                variant: plan.variant,
                variant_name: plan.variant_name,
                vram_gb: plan.vram_gb,
                nonce,
                phase: Phase::Deploying,
                step: STEP_WAIT.into(),
                progress: None,
                error: None,
                started_at: now_ms(),
                ready_at: None,
                log,
                package: plan.package,
                machine_sig: plan.machine_sig,
                static_version: None,
                web_path: plan.web_path,
                mirror: plan.mirror,
                mirror_skip: plan.mirror_skip,
                frozen: plan.frozen,
                tokens: plan.tokens,
                secrets: plan.secrets,
                notified: false,
                sent: HashMap::new(),
            },
        );
        let outdated = matches!(m.version.as_deref(), Some(v) if v != AGENT_VERSION.as_str());
        if m.tunnel.is_some() && !outdated {
            Reach::Want
        } else if m.installing {
            Reach::Wait
        } else {
            Reach::Start
        }
    };
    let mut saved = acct.persist_runtime(session, "部署插件");
    push_instance(acct, session, plugin);
    acct.log("info", format!("{session}：{line}"));
    match reach {
        Reach::Want => send_want(acct, session),
        Reach::Wait => {}
        Reach::Start => saved = start_agent(acct, session)?,
    }
    Ok(saved.message(format!("已开始在 {session} 上部署「{name}」")))
}

/// Stop a plugin on a machine: its deployment is removed and the agent stops the service
/// (its files stay on the machine, so a later deployment is fast).
pub fn stop(acct: &Acct, session: &str, plugin: &str) -> Result<String, String> {
    let removed = acct.rt.agents.lock().unwrap().get_mut(session).and_then(|m| m.instances.remove(plugin));
    let Some(inst) = removed else { return Err("这台机器上没有部署这个插件".into()) };
    let saved = acct.persist_runtime(session, "停止插件");
    push_instance(acct, session, plugin);
    send_want(acct, session);
    let msg = saved.message(format!("已停止 {session} 上的「{}」", inst.name));
    acct.log("info", &msg);
    Ok(msg)
}

/// Restart (or update) the agent of a held machine; its services keep running and the new
/// agent adopts them.
pub fn restart_agent(acct: &Acct, session: &str) -> Result<String, String> {
    if acct.status().machine(session).is_none() {
        return Err(format!("这个账号没有持有机器 {session}"));
    }
    let saved = start_agent(acct, session)?;
    let msg = saved.message(format!("正在重启 {session} 上的代理程序"));
    acct.log("info", &msg);
    Ok(msg)
}

/// Start the agent on a machine through `colab exec`. It gets `want` once it connects.
fn start_agent(acct: &Acct, session: &str) -> Result<crate::state::SaveOutcome, String> {
    let base = public_base(&acct.app)?;
    let token = {
        let mut map = acct.rt.agents.lock().unwrap();
        let m = map.entry(session.to_string()).or_default();
        if m.installing {
            return Err("正在启动代理程序，请稍候".into());
        }
        m.installing = true;
        if let Some(t) = m.token.clone() {
            t
        } else {
            // a new token; the running agent's one stays valid until the new agent says hello
            let t = auth::random_token(40);
            if m.old_hash.is_none() {
                m.old_hash = m.token_hash.take();
            }
            m.token_hash = Some(auth::sha256_hex(t.as_bytes()));
            m.token = Some(t.clone());
            t
        }
    };
    let saved = acct.persist_runtime(session, "启动代理程序");
    push_agent(acct, session);
    let cfg = json!({ "url": base, "token": token, "session": session, "version": AGENT_VERSION.as_str() }).to_string();
    let (acct, session) = (acct.clone(), session.to_string());
    tokio::spawn(async move {
        let code = install_code(&cfg);
        let args = vec!["exec".to_string(), "-s".to_string(), session.clone()];
        let outcome = match colab::run(&acct, &args, Some(code), Duration::from_secs(120), &[], None).await {
            Ok(out) if out.ok() && out.stdout.contains("AGENT_STARTED") => Ok(()),
            Ok(out) => Err(out.summary()),
            Err(e) => Err(format!("{e:#}")),
        };
        let touched: Vec<String> = {
            let mut map = acct.rt.agents.lock().unwrap();
            let Some(m) = map.get_mut(&session) else { return };
            m.installing = false;
            let mut touched = Vec::new();
            for (id, inst) in m.instances.iter_mut().filter(|entry| entry.1.phase == Phase::Deploying) {
                match &outcome {
                    Ok(()) => push_line(inst, "代理程序已在机器上启动".into()),
                    Err(e) => {
                        inst.phase = Phase::Failed;
                        inst.error = Some(format!("启动代理程序失败：{e}"));
                        inst.notified = true;
                        push_line(inst, "启动代理程序失败".into());
                    }
                }
                touched.push(id.clone());
            }
            touched
        };
        acct.persist_runtime(&session, "更新代理程序启动结果");
        push_agent(&acct, &session);
        for plugin in &touched {
            push_instance(&acct, &session, plugin);
        }
        match outcome {
            Ok(()) => acct.log("info", format!("已在 {session} 上启动代理程序")),
            Err(e) => acct.log("warn", format!("{session} 上的代理程序启动失败：{e}")),
        }
    });
    Ok(saved)
}

/// A held machine went away (released, lost or removed from the panel): its agent state and
/// deployments go, the agent is told to stop everything and the tunnel is shut down. Its token
/// is no longer accepted, so an agent that reconnects gets 401 and stops too.
pub fn forget_machine(acct: &Acct, session: &str) {
    let Some(m) = acct.rt.agents.lock().unwrap().remove(session) else { return };
    if let Some(t) = &m.tunnel {
        t.send(T_STOP, 0, &[]);
        t.shutdown();
    }
    acct.persist_runtime(session, "移除机器部署");
    for plugin in m.instances.keys() {
        let payload = json!({ "account": acct.id(), "session": session, "plugin": plugin, "state": Value::Null });
        let _ = acct.app.events.send(("instance".into(), payload.to_string()));
    }
    let payload = json!({ "account": acct.id(), "session": session, "agent": Value::Null });
    let _ = acct.app.events.send(("agent".into(), payload.to_string()));
}

/// Python run in the kernel: stop older agents (of this layout or the old ComfyUI one), write
/// the agent and its helper module, start the agent detached.
fn install_code(cfg: &str) -> String {
    let q = |s: &str| serde_json::to_string(s).unwrap_or_default(); // a JSON string is a valid Python literal
    format!(
        r#"def _colab_grabber_agent_install():
    # wrapped in a function so nothing is left in the notebook's namespace
    import os, signal, subprocess, sys, time
    root = '/content/cg'
    me = os.getpid()

    def agents():
        found = []
        for d in os.listdir('/proc'):
            if not d.isdigit() or int(d) == me:
                continue
            try:
                with open('/proc/%s/cmdline' % d, 'rb') as f:
                    cmd = f.read()
            except Exception:
                continue
            if b'colab_grabber_agent.py' in cmd or b'colab_grabber_comfy_agent.py' in cmd:
                found.append(int(d))
        return found

    # the services of an earlier agent keep running: the new one adopts them
    for sig in (signal.SIGTERM, signal.SIGKILL):
        for pid in agents():
            try:
                os.kill(pid, sig)
            except Exception:
                pass
        for _ in range(50):
            if not agents():
                break
            time.sleep(0.1)
    os.makedirs(root + '/lib', exist_ok=True)
    for path, text in ((root + '/colab_grabber_agent.py', {agent}), (root + '/lib/cg.py', {cg})):
        with open(path + '.tmp', 'w', encoding='utf-8') as f:
            f.write(text)
        os.replace(path + '.tmp', path)
    env = dict(os.environ, CG_AGENT={cfg})
    log = open(root + '/agent.log', 'ab')
    proc = subprocess.Popen([sys.executable, root + '/colab_grabber_agent.py'], cwd=root, env=env,
                            stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    log.close()
    print('AGENT_STARTED', proc.pid)
_colab_grabber_agent_install()
del _colab_grabber_agent_install
"#,
        agent = q(AGENT_PY),
        cg = q(CG_PY),
        cfg = q(cfg),
    )
}

/// Tell the machine's agent which deployments it should run.
fn send_want(acct: &Acct, session: &str) {
    let tokens = acct.app.tokens();
    let cfgs = acct.app.plugin_configs();
    let none = Map::new();
    let sent = {
        let map = acct.rt.agents.lock().unwrap();
        map.get(session).and_then(|m| {
            let t = m.tunnel.clone()?;
            let list: Vec<Value> = m
                .instances
                .values()
                .map(|i| {
                    let settings = cfgs.get(&i.plugin).map(|c| &c.settings).unwrap_or(&none);
                    plugins::wire(&i.frozen, &i.tokens, &i.secrets, settings, &tokens)
                })
                .collect();
            Some((t, list))
        })
    };
    if let Some((tunnel, list)) = sent {
        let msg = json!({ "op": "want", "instances": list });
        tunnel.send(T_CTRL, 0, msg.to_string().as_bytes());
    }
}

/// A plugin's live settings or extra models changed: every running deployment gets them at once.
pub fn live_changed(app: &AppState, plugin: &str) {
    let Some(inst) = plugins::get(app, plugin) else { return };
    let Some(live) = plugins::live_part(app, &inst) else { return };
    let mut changed = Vec::new();
    for acct in app.all_accts() {
        let sessions: Vec<String> = {
            let mut map = acct.rt.agents.lock().unwrap();
            map.iter_mut()
                .filter_map(|(session, m)| {
                    let i = m.instances.get_mut(plugin)?;
                    plugins::apply_live(&mut i.frozen, &live);
                    Some(session.clone())
                })
                .collect()
        };
        for session in &sessions {
            send_want(&acct, session);
            changed.push(format!("{}/{session}", acct.id()));
        }
    }
    if !changed.is_empty() {
        app.persist_runtime(None, Some(&changed.join("、")), &format!("更新插件 {plugin} 的运行设置"));
    }
}

// ---------- agent endpoints ----------

fn bearer(headers: &HeaderMap) -> Option<String> {
    let v = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")).map(|s| s.trim().to_string())
}

/// The machine whose agent holds this bearer token: its account, its session, and the hash of
/// the token used.
pub fn by_token(app: &AppState, headers: &HeaderMap) -> Option<(Acct, String, String)> {
    let token = bearer(headers).filter(|t| !t.is_empty())?;
    let hash = auth::sha256_hex(token.as_bytes());
    for acct in app.all_accts() {
        let found = {
            let map = acct.rt.agents.lock().unwrap();
            map.iter().find_map(|(session, m)| {
                let hit = [m.token_hash.as_deref(), m.old_hash.as_deref()]
                    .into_iter()
                    .flatten()
                    .any(|h| auth::ct_eq(h.as_bytes(), hash.as_bytes()));
                hit.then(|| session.clone())
            })
        };
        if let Some(session) = found {
            return Some((acct, session, hash));
        }
    }
    None
}

/// A status report of the agent about one deployment.
#[derive(Deserialize)]
pub struct AgentStatus {
    plugin: String,
    nonce: String,
    #[serde(default)]
    step: Option<String>,
    #[serde(default)]
    progress: Option<f64>,
    #[serde(default)]
    line: Option<String>,
    #[serde(default)]
    phase: Option<String>,
    #[serde(default)]
    error: Option<String>,
}

enum Announce {
    Ready,
    Failed(String),
}

/// A report of a deployment's progress. One with another nonce than the deployment's is ignored.
pub fn agent_status(acct: &Acct, session: &str, s: AgentStatus) {
    let (announce, phase_changed, name, web_path) = {
        let mut map = acct.rt.agents.lock().unwrap();
        let Some(inst) = map.get_mut(session).and_then(|m| m.instances.get_mut(&s.plugin)) else { return };
        if inst.nonce != s.nonce {
            return;
        }
        let before = inst.phase;
        if let Some(step) = s.step {
            inst.step = step.chars().take(200).collect();
            inst.progress = None;
            let line = format!("▶ {}", inst.step);
            push_line(inst, line);
        }
        if let Some(p) = s.progress.filter(|p| p.is_finite()) {
            inst.progress = Some(p.clamp(0.0, 100.0));
        }
        if let Some(line) = s.line {
            push_line(inst, line.chars().take(500).collect());
        }
        let mut announce = None;
        match s.phase.as_deref() {
            Some("deploying") => inst.phase = Phase::Deploying,
            Some("ready") => {
                if mark_ready(inst) {
                    announce = Some(Announce::Ready);
                }
            }
            Some("failed") => {
                let error: String = s.error.unwrap_or_default().chars().take(3000).collect();
                let tail = last_line(Some(&error));
                inst.phase = Phase::Failed;
                inst.error = Some(if error.trim().is_empty() { "部署失败".into() } else { error });
                inst.notified = true;
                announce = Some(Announce::Failed(tail));
            }
            Some("stopped") => {
                inst.phase = Phase::Failed;
                inst.error = Some("服务已停止".into());
                push_line(inst, "服务已停止".into());
            }
            _ => {}
        }
        (announce, inst.phase != before, inst.name.clone(), inst.web_path.clone())
    };
    if phase_changed {
        acct.persist_runtime(session, "更新部署阶段");
    }
    push_instance(acct, session, &s.plugin);
    announce_event(acct, session, &s.plugin, &name, web_path.as_deref(), announce);
}

/// Mark a deployment ready; true the first time for it.
fn mark_ready(inst: &mut Instance) -> bool {
    inst.phase = Phase::Ready;
    inst.step = STEP_RUNNING.into();
    inst.progress = None;
    inst.error = None;
    if inst.ready_at.is_none() {
        inst.ready_at = Some(now_ms());
    }
    let first = !inst.notified;
    inst.notified = true;
    let line = if first { format!("「{}」已就绪", inst.name) } else { "服务已恢复".to_string() };
    push_line(inst, line);
    first
}

fn announce_event(acct: &Acct, session: &str, plugin: &str, name: &str, web_path: Option<&str>, announce: Option<Announce>) {
    match announce {
        Some(Announce::Ready) => {
            let base = acct.app.probe_config().public_url.trim().trim_end_matches('/').to_string();
            let msg = match web_path {
                Some(p) => format!("{session} 上的「{name}」已就绪：{base}{}", page_url(acct.id(), session, plugin, p)),
                None => format!("{session} 上的「{name}」已就绪"),
            };
            acct.log("info", &msg);
        }
        Some(Announce::Failed(tail)) => {
            let msg = format!("{session} 上的「{name}」部署失败：{tail}");
            acct.log("error", &msg);
        }
        None => {}
    }
}

/// Where the files of one of a deployment's syncs are kept on the panel.
pub struct SyncTarget {
    pub mode: String,
    pub base: PathBuf,
    pub kinds: Vec<String>,
    pub max_file: u64,
}

impl SyncTarget {
    /// An `uploads` sync only takes the kinds it declares.
    fn kind_ok(&self, rel: &str) -> bool {
        self.mode != "uploads" || self.kinds.is_empty() || self.kinds.iter().any(|k| k == library::kind_of(rel))
    }
}

/// The sync a file call is about. Refused unless the machine has a deployment of the plugin
/// and that deployment declares the sync.
pub fn sync_target(acct: &Acct, session: &str, plugin: &str, sync: &str) -> Result<SyncTarget, String> {
    if !plugins::valid_id(plugin) || !plugins::valid_short(sync) {
        return Err("插件或同步的名字不对".into());
    }
    let decl = {
        let map = acct.rt.agents.lock().unwrap();
        let inst = map.get(session).and_then(|m| m.instances.get(plugin)).ok_or("这台机器上没有部署这个插件")?;
        inst.frozen
            .get("syncs")
            .and_then(Value::as_array)
            .and_then(|list| list.iter().find(|s| s.get("name").and_then(Value::as_str) == Some(sync)))
            .cloned()
    };
    let decl = decl.ok_or("插件没有声明这个同步")?;
    let mode = decl.get("mode").and_then(Value::as_str).unwrap_or("").to_string();
    let kinds = decl
        .get("kinds")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|k| k.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    let max_file = decl.get("max_file").and_then(Value::as_u64).unwrap_or(200 << 20);
    let data = &acct.app.data_dir;
    let base = match mode.as_str() {
        "shared" => plugins::shared_dir(data, plugin, sync),
        "uploads" => library::uploads_dir(data),
        "outputs" => library::generated_dir(data, plugin),
        _ => return Err("未知的同步方式".into()),
    };
    Ok(SyncTarget { mode, base, kinds, max_file })
}

/// The panel's files of a `shared` or `uploads` sync.
pub fn sync_files(t: &SyncTarget) -> Result<Vec<library::FileInfo>, String> {
    if t.mode == "outputs" {
        return Err("outputs 同步只从机器传到面板".into());
    }
    let mut files = library::list_files(&t.base);
    files.retain(|f| t.kind_ok(&f.path));
    Ok(files)
}

pub fn sync_read(t: &SyncTarget, rel: &str) -> Result<Option<Vec<u8>>, String> {
    if t.mode == "outputs" {
        return Err("outputs 同步只从机器传到面板".into());
    }
    if !t.kind_ok(rel) {
        return Ok(None);
    }
    let path = library::safe_join(&t.base, rel).ok_or("非法路径")?;
    match std::fs::read(path) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// One chunk of a file a machine sends; returns where it is kept once complete.
#[allow(clippy::too_many_arguments)]
pub fn sync_put(
    acct: &Acct,
    session: &str,
    plugin: &str,
    sync: &str,
    t: &SyncTarget,
    rel: &str,
    offset: u64,
    total: u64,
    mtime: i64,
    data: &[u8],
) -> Result<Option<String>, String> {
    if !t.kind_ok(rel) {
        return Err(format!("这个同步只收这些类型的文件：{}", t.kinds.join("、")));
    }
    let max = t.max_file.min(library::MAX_FILE);
    let Some(tmp) = library::put_chunk(&t.base, rel, offset, total, mtime, data, max)? else { return Ok(None) };
    let placed = if t.mode == "outputs" {
        place_output(acct, session, plugin, sync, &t.base, rel, &tmp, total, mtime)
    } else {
        let target = library::safe_join(&t.base, rel).ok_or("非法路径")?;
        std::fs::rename(&tmp, &target).map(|()| rel.to_string()).map_err(|e| e.to_string())
    };
    if placed.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    let stored = placed?;
    if t.mode == "uploads" {
        library::forget_thumb(&acct.app.data_dir, &format!("uploads/{stored}"));
    }
    Ok(Some(stored))
}

/// Put a complete generated file in its place. Services number their files from 1 on every
/// machine, so another machine sends other files under names the panel has: those stay, and
/// the new file gets a free name. Only a file this deployment sent itself is replaced (it
/// changed on the machine).
#[allow(clippy::too_many_arguments)]
fn place_output(
    acct: &Acct,
    session: &str,
    plugin: &str,
    sync: &str,
    base: &Path,
    rel: &str,
    tmp: &Path,
    size: u64,
    mtime: i64,
) -> Result<String, String> {
    let key = format!("{sync}/{rel}");
    let mut map = acct.rt.agents.lock().unwrap();
    let mut inst = map.get_mut(session).and_then(|m| m.instances.get_mut(plugin));
    let stored = match inst.as_ref().and_then(|i| i.sent.get(&key).cloned()) {
        Some(prev) => prev,
        None => {
            let target = library::safe_join(base, rel).ok_or("非法路径")?;
            match std::fs::metadata(&target) {
                // the same file again (sent before the panel restarted) just takes its place
                Ok(m) if m.len() != size || library::mtime_of(&m) != mtime => {
                    library::free_name(base, rel).ok_or("给文件起名失败")?
                }
                _ => rel.to_string(),
            }
        }
    };
    let target = library::safe_join(base, &stored).ok_or("非法路径")?;
    std::fs::rename(tmp, &target).map_err(|e| e.to_string())?;
    if let Some(i) = inst.as_mut() {
        if i.sent.len() >= 50_000 {
            i.sent.clear();
        }
        i.sent.insert(key, stored.clone());
    }
    Ok(stored)
}

/// A machine deleted a file of a `shared` or `uploads` sync.
pub fn sync_delete(app: &AppState, t: &SyncTarget, rel: &str) -> Result<(), String> {
    if t.mode == "outputs" {
        return Err("outputs 同步的文件不会从面板删除".into());
    }
    if !t.kind_ok(rel) {
        return Ok(());
    }
    let path = library::safe_join(&t.base, rel).ok_or("非法路径")?;
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.to_string()),
    }
    if t.mode == "uploads" {
        library::forget_thumb(&app.data_dir, &format!("uploads/{rel}"));
    }
    Ok(())
}

/// The plugin package for a machine that has a deployment of it.
pub fn package_for(acct: &Acct, session: &str, plugin: &str) -> Result<(Vec<u8>, String), String> {
    let deployed = acct.rt.agents.lock().unwrap().get(session).is_some_and(|m| m.instances.contains_key(plugin));
    if !deployed {
        return Err("这台机器上没有部署这个插件".into());
    }
    plugins::package(&acct.app, plugin)
}

// ---------- the service's static files, mirrored on the panel ----------

fn static_root(data_dir: &Path, plugin: &str) -> PathBuf {
    data_dir.join("plugin-static").join(plugin)
}

fn valid_version(v: &str) -> bool {
    !v.is_empty() && v.len() <= 40 && v.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// Static mirror calls are for deployments whose plugin allows a mirror.
pub fn mirror_allowed(acct: &Acct, session: &str, plugin: &str) -> Result<(), String> {
    let map = acct.rt.agents.lock().unwrap();
    match map.get(session).and_then(|m| m.instances.get(plugin)) {
        None => Err("这台机器上没有部署这个插件".into()),
        Some(i) if !i.mirror => Err("这个插件没有开启静态文件镜像（web_ui.mirror）".into()),
        Some(_) => Ok(()),
    }
}

pub fn has_static(app: &AppState, plugin: &str, version: &str) -> bool {
    plugins::valid_id(plugin)
        && valid_version(version)
        && static_root(&app.data_dir, plugin).join(version).join("index.html").is_file()
}

/// Receive a mirror as a .tgz in chunks; it is unpacked once complete.
pub fn put_static_chunk(
    app: &AppState,
    plugin: &str,
    uploader: &str,
    version: &str,
    offset: u64,
    total: u64,
    data: &[u8],
) -> Result<bool, String> {
    use std::io::Write;
    if !plugins::valid_id(plugin) || !valid_version(version) || total > 512 << 20 || offset + data.len() as u64 > total {
        return Err("版本号无效或文件太大".into());
    }
    let root = static_root(&app.data_dir, plugin);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let upload = root.join(format!(".upload-{version}-{uploader}.tgz"));
    let opened = if offset == 0 {
        std::fs::File::create(&upload)
    } else {
        let len = std::fs::metadata(&upload).map(|m| m.len()).unwrap_or(u64::MAX);
        if len != offset {
            return Err("分块顺序不对，请从头重传".into());
        }
        std::fs::OpenOptions::new().append(true).open(&upload)
    };
    let mut f = opened.map_err(|e| e.to_string())?;
    f.write_all(data).map_err(|e| e.to_string())?;
    drop(f);
    if offset + (data.len() as u64) < total {
        return Ok(false);
    }
    let result = unpack_static(&root, version, &upload);
    let _ = std::fs::remove_file(&upload);
    result.map(|()| true)
}

fn unpack_static(root: &Path, version: &str, tgz: &Path) -> Result<(), String> {
    let tmp = root.join(format!(".tmp-{version}-{}", auth::random_token(8)));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let unpacked = (|| -> io::Result<()> {
        let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(std::fs::File::open(tgz)?));
        for entry in archive.entries()? {
            let mut entry = entry?;
            // plain files and directories only: no links that could point outside the mirror
            let kind = entry.header().entry_type();
            if kind.is_file() || kind.is_dir() {
                // false = skipped because the path would leave the target directory
                let _ = entry.unpack_in(&tmp)?;
            }
        }
        Ok(())
    })();
    if let Err(e) = unpacked {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err(format!("解压静态文件失败：{e}"));
    }
    if !tmp.join("index.html").is_file() {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err("静态文件压缩包里没有 index.html".into());
    }
    let dst = root.join(version);
    let _ = std::fs::remove_dir_all(&dst);
    std::fs::rename(&tmp, &dst).map_err(|e| e.to_string())?;
    // keep the three most recent versions
    if let Ok(entries) = std::fs::read_dir(root) {
        let mut dirs: Vec<(std::time::SystemTime, PathBuf)> = entries
            .flatten()
            .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false) && !e.file_name().to_string_lossy().starts_with('.'))
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
            .collect();
        dirs.sort_by_key(|a| std::cmp::Reverse(a.0));
        for (_, old) in dirs.into_iter().skip(3) {
            let _ = std::fs::remove_dir_all(old);
        }
    }
    Ok(())
}

/// The agent says the service of this deployment runs this (mirrored) version.
pub fn activate_static(acct: &Acct, session: &str, plugin: &str, version: &str) -> Result<(), String> {
    if !has_static(&acct.app, plugin, version) {
        return Err("面板上没有这个版本的静态文件".into());
    }
    let found = {
        let mut map = acct.rt.agents.lock().unwrap();
        match map.get_mut(session).and_then(|m| m.instances.get_mut(plugin)) {
            Some(i) => {
                i.static_version = Some(version.to_string());
                true
            }
            None => false,
        }
    };
    if !found {
        return Err("这台机器上没有部署这个插件".into());
    }
    acct.persist_runtime(session, "更新静态资源版本");
    Ok(())
}

fn static_mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "ico" => "image/x-icon",
        "txt" => "text/plain; charset=utf-8",
        _ => library::content_type(path),
    }
}

/// Build files of a page: the name carries a content hash, so they never change.
static HASHED_ASSET: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"^/assets/[^/?]+-[A-Za-z0-9_-]{8,}\.(?:js|mjs|css|woff2?|ttf|wasm)(?:\?.*)?$").unwrap()
});

/// The page a plugin's own UI starts with, of the path a request asks for.
fn is_page(path: &str) -> bool {
    matches!(path.split('?').next().unwrap_or("/"), "/" | "/index.html")
}

/// What stands before the title of a plugin's own page (ComfyUI), so that the browser tabs of
/// several machines tell apart: the machine's GPU and when it was grabbed, `L4 12-13 19:11`.
fn tab_label(label: &str, since_ms: i64, zone: FixedOffset) -> String {
    let gpu = label.trim();
    let gpu = gpu.strip_prefix("GPU ").or_else(|| gpu.strip_prefix("TPU ")).unwrap_or(gpu);
    let gpu = gpu.split('（').next().unwrap_or(gpu).trim();
    let at = Utc.timestamp_millis_opt(since_ms).single().unwrap_or_else(Utc::now).with_timezone(&zone);
    format!("{gpu} {}", at.format("%m-%d %H:%M"))
}

/// The tab label of a machine this account holds.
fn machine_tab_label(acct: &Acct, session: &str) -> Option<String> {
    let m = acct.pick_machine(Some(session)).ok()?;
    Some(tab_label(&m.label, m.since, crate::openai::tz_offset()))
}

/// A page with a script before its `</head>` that keeps `label · ` in front of the title, whatever
/// the page sets it to later (ComfyUI shows its progress and the workflow's name there).
fn with_tab_label(html: &[u8], label: &str) -> Option<Vec<u8>> {
    let text = std::str::from_utf8(html).ok()?;
    // ASCII lowercasing keeps every byte where it is
    let at = text.to_ascii_lowercase().find("</head>")?;
    let prefix = serde_json::to_string(&format!("{label} · ")).ok()?.replace('<', "\\u003c");
    let script = format!(
        "<script>(()=>{{const p={prefix};const f=()=>{{if(!document.title.startsWith(p))document.title=p+document.title;}};\
         f();new MutationObserver(f).observe(document.head,{{subtree:true,childList:true,characterData:true}});}})();</script>"
    );
    let mut out = String::with_capacity(text.len() + script.len());
    out.push_str(&text[..at]);
    out.push_str(&script);
    out.push_str(&text[at..]);
    Some(out.into_bytes())
}

/// A GET for the page of a deployment with a mirror is served from the mirror when it has the
/// file (but paths of `mirror_skip`). The page itself gets the machine's tab label.
async fn serve_static(
    app: &AppState,
    plugin: &str,
    t: &Target,
    method: &Method,
    path: &str,
    label: Option<&str>,
) -> Option<Response> {
    if *method != Method::GET && *method != Method::HEAD {
        return None;
    }
    let version = t.static_version.as_deref()?;
    let clean = path.split('?').next().unwrap_or("/");
    if clean.contains('%') || t.mirror_skip.iter().any(|p| clean.starts_with(p.as_str())) {
        return None;
    }
    let rel = if clean == "/" { "index.html" } else { clean.trim_start_matches('/') };
    let file = library::safe_join(&static_root(&app.data_dir, plugin).join(version), rel)?;
    let bytes = tokio::fs::read(&file).await.ok()?;
    let bytes = match label.filter(|_| rel == "index.html") {
        Some(l) => with_tab_label(&bytes, l).unwrap_or(bytes),
        None => bytes,
    };
    let cache = if HASHED_ASSET.is_match(path) { "private, max-age=31536000, immutable" } else { "no-cache" };
    Some(([(header::CONTENT_TYPE, static_mime(rel)), (header::CACHE_CONTROL, cache)], bytes).into_response())
}

// ---------- tunnel ----------

static GENERATION: AtomicU64 = AtomicU64::new(1);

pub struct Tunnel {
    generation: u64,
    /// The hash of the token this connection was made with.
    hash: String,
    tx: mpsc::UnboundedSender<Message>,
    streams: Mutex<HashMap<u32, StreamTx>>,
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
    fn send(&self, kind: u8, id: u32, payload: &[u8]) -> bool {
        let mut v = Vec::with_capacity(5 + payload.len());
        v.push(kind);
        v.extend_from_slice(&id.to_be_bytes());
        v.extend_from_slice(payload);
        self.tx.send(Message::Binary(v)).is_ok()
    }

    fn open(&self, s: StreamTx) -> u32 {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.streams.lock().unwrap().insert(id, s);
        id
    }

    /// Abandon a stream (the browser went away); tells the agent if it was still open.
    fn cancel(&self, id: u32) {
        if self.streams.lock().unwrap().remove(&id).is_some() {
            self.send(T_CANCEL, id, &[]);
        }
    }

    /// Dropping the senders ends every waiting request and socket.
    fn close_all(&self) {
        self.streams.lock().unwrap().clear();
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
        generation: GENERATION.fetch_add(1, Ordering::Relaxed),
        hash,
        tx,
        streams: Mutex::new(HashMap::new()),
        next: AtomicU32::new(1),
    });
    let old = {
        let mut map = acct.rt.agents.lock().unwrap();
        match map.get_mut(&session) {
            Some(m) => m.tunnel.replace(tunnel.clone()),
            None => return,
        }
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
            Some(m) if m.tunnel.as_ref().is_some_and(|t| t.generation == tunnel.generation) => {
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

fn on_control(acct: &Acct, session: &str, tunnel: &Arc<Tunnel>, msg: &Value) {
    if msg.get("op").and_then(Value::as_str) == Some("hello") {
        on_hello(acct, session, tunnel, msg);
    }
}

/// The agent's first message: its version and the services it runs. The deployments it
/// reports ready (with their current nonce) are ready; then it gets `want`.
fn on_hello(acct: &Acct, session: &str, tunnel: &Arc<Tunnel>, msg: &Value) {
    let version: String = msg.get("agent_version").and_then(Value::as_str).unwrap_or("").chars().take(64).collect();
    let services: Vec<(String, String, String)> = msg
        .get("services")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|s| {
                    Some((
                        s.get("plugin")?.as_str()?.to_string(),
                        s.get("nonce")?.as_str()?.to_string(),
                        s.get("phase").and_then(Value::as_str).unwrap_or("").to_string(),
                    ))
                })
                .collect()
        })
        .unwrap_or_default();
    let mut announce = Vec::new();
    {
        let mut map = acct.rt.agents.lock().unwrap();
        let Some(m) = map.get_mut(session) else { return };
        if !m.tunnel.as_ref().is_some_and(|t| t.generation == tunnel.generation) {
            return;
        }
        if m.old_hash.as_deref() == Some(tunnel.hash.as_str()) {
            // the agent that was to be replaced is still the one that runs: its token stays
            m.token_hash = m.old_hash.take();
            m.token = None;
        } else {
            m.old_hash = None;
        }
        m.version = Some(version.clone());
        for (plugin, nonce, phase) in services {
            let Some(inst) = m.instances.get_mut(&plugin) else { continue };
            if inst.nonce != nonce {
                continue;
            }
            match phase.as_str() {
                "ready" if inst.phase != Phase::Ready => {
                    if mark_ready(inst) {
                        announce.push((plugin.clone(), inst.name.clone(), inst.web_path.clone(), Announce::Ready));
                    }
                }
                "ready" => inst.step = STEP_RUNNING.into(),
                "failed" if inst.phase != Phase::Failed => {
                    inst.phase = Phase::Failed;
                    inst.error = Some("部署失败（详情见机器上的日志）".into());
                    if !inst.notified {
                        inst.notified = true;
                        announce.push((plugin.clone(), inst.name.clone(), None, Announce::Failed("详情见机器上的日志".into())));
                    }
                }
                _ => continue,
            }
        }
    }
    acct.persist_runtime(session, "同步代理程序状态");
    send_want(acct, session);
    push_agent(acct, session);
    push_all_instances(acct, session);
    for (plugin, name, web_path, a) in announce {
        announce_event(acct, session, &plugin, &name, web_path.as_deref(), Some(a));
    }
    if version != AGENT_VERSION.as_str() {
        acct.log("info", format!("{session} 上的代理程序有新版本：下次部署或点「更新代理程序」时更新"));
    }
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
fn forward_headers(h: &HeaderMap) -> Vec<[String; 2]> {
    h.iter()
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
        .collect()
}

/// Latin-1 text back to the original header bytes.
fn latin1(s: &str) -> Option<Vec<u8>> {
    s.chars().map(|c| u8::try_from(u32::from(c)).ok()).collect()
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// What a request to a plugin's page needs to know about the deployment.
struct Target {
    tunnel: Option<Arc<Tunnel>>,
    ready: bool,
    static_version: Option<String>,
    mirror_skip: Vec<String>,
}

fn target(acct: &Acct, session: &str, plugin: &str) -> Target {
    let map = acct.rt.agents.lock().unwrap();
    let m = map.get(session);
    let inst = m.and_then(|m| m.instances.get(plugin));
    Target {
        tunnel: m.and_then(|m| m.tunnel.clone()),
        ready: inst.is_some_and(|i| i.phase == Phase::Ready),
        static_version: inst.filter(|i| i.mirror).and_then(|i| i.static_version.clone()),
        mirror_skip: inst.map(|i| i.mirror_skip.clone()).unwrap_or_default(),
    }
}

/// The plugin's name and why its service cannot answer on this machine now.
fn not_ready_parts(acct: &Acct, session: &str, plugin: &str) -> (String, String) {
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
    let t = target(acct, session, plugin);
    let tunnel = match t.tunnel {
        Some(tunnel) if t.ready => tunnel,
        _ => return Err(ServiceError::NotReady(not_ready_text(acct, session, plugin))),
    };
    let (head_tx, head_rx) = oneshot::channel();
    let (body_tx, body_rx) = mpsc::unbounded_channel();
    let id = tunnel.open(StreamTx::Http { head: Some(head_tx), body: body_tx });
    let head = json!({ "t": plugin, "m": method.as_str(), "p": path, "h": headers });
    tunnel.send(T_HTTP_REQ, id, head.to_string().as_bytes());
    for chunk in body.chunks(BODY_CHUNK) {
        tunnel.send(T_HTTP_BODY, id, chunk);
    }
    tunnel.send(T_HTTP_END, id, &[]);
    let head = match tokio::time::timeout(head_timeout, head_rx).await {
        Ok(Ok(Ok(h))) => h,
        Ok(Ok(Err(e))) => return Err(ServiceError::Failed(format!("插件请求失败：{e}"))),
        Ok(Err(_)) => return Err(ServiceError::Failed("与插件的连接断开了".into())),
        Err(_) => {
            tunnel.cancel(id);
            return Err(ServiceError::Timeout);
        }
    };
    let stream = BodyStream { rx: UnboundedReceiverStream::new(body_rx), tunnel, id, finished: false };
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
    let t = target(acct, session, plugin);
    if !t.ready {
        return not_ready(acct, session, plugin, path, headers);
    }
    // the page of the plugin's own UI carries the machine's label in its title
    let label = if is_page(path) { machine_tab_label(acct, session) } else { None };
    if let Some(r) = serve_static(&acct.app, plugin, &t, &method, path, label.as_deref()).await {
        return r;
    }
    let is_get = method == Method::GET;
    let head = match service_request(acct, session, plugin, method, path, forward_headers(headers), body, HEAD_TIMEOUT).await {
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
    // not on the mirror (yet): the label goes into the page on its way through
    if let Some(label) = label.as_deref().filter(|_| is_get && status == 200 && labelable(&resp_headers)) {
        return labelled_page(&resp_headers, stream, label).await;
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

/// Whether a service's answer is a page the tab label can go into: HTML as it is (not compressed),
/// of a known size that is small enough.
fn labelable(headers: &[[String; 2]]) -> bool {
    let get = |name: &str| headers.iter().find(|[k, _]| k.eq_ignore_ascii_case(name)).map(|[_, v]| v.trim().to_ascii_lowercase());
    get("content-type").is_some_and(|t| t.starts_with("text/html"))
        && get("content-encoding").is_none_or(|e| e.is_empty() || e == "identity")
        && get("content-length").and_then(|n| n.parse::<usize>().ok()).is_some_and(|n| n <= LABEL_PAGE_MAX)
}

/// The page of a plugin's own UI as its service sent it, with the machine's tab label put in.
async fn labelled_page(resp_headers: &[[String; 2]], mut stream: BodyStream, label: &str) -> Response {
    let mut page: Vec<u8> = Vec::new();
    while let Some(chunk) = stream.next().await {
        match chunk {
            Ok(bytes) if page.len() + bytes.len() <= LABEL_PAGE_MAX => page.extend_from_slice(&bytes),
            _ => return (StatusCode::BAD_GATEWAY, Json(json!({ "error": "读插件的页面失败" }))).into_response(),
        }
    }
    let page = with_tab_label(&page, label).unwrap_or(page);
    let mut builder = Response::builder().status(StatusCode::OK);
    for [k, v] in resp_headers {
        // the length is the changed page's: axum sets it
        if hop_by_hop(k) || k.eq_ignore_ascii_case("content-length") {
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
pub async fn proxy_ws(acct: Acct, session: String, plugin: String, path: String, socket: WebSocket) {
    let tunnel = acct.rt.agents.lock().unwrap().get(&session).and_then(|m| m.tunnel.clone());
    let Some(t) = tunnel else { return };
    let (ev_tx, mut ev_rx) = mpsc::unbounded_channel();
    let id = t.open(StreamTx::Ws(ev_tx));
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
    if t.streams.lock().unwrap().remove(&id).is_some() {
        t.send(T_WS_CLOSE, id, &[]);
    }
    let _ = sink.close().await;
}

/// A GET answered by the agent itself (target `_agent`): the body, when it answered 2xx.
async fn agent_get(t: &Arc<Tunnel>, path: &str) -> Result<Vec<u8>, String> {
    let (head_tx, head_rx) = oneshot::channel();
    let (body_tx, mut body_rx) = mpsc::unbounded_channel();
    let id = t.open(StreamTx::Http { head: Some(head_tx), body: body_tx });
    let head = json!({ "t": "_agent", "m": "GET", "p": path, "h": [] });
    t.send(T_HTTP_REQ, id, head.to_string().as_bytes());
    t.send(T_HTTP_END, id, &[]);
    let head = match tokio::time::timeout(Duration::from_secs(10), head_rx).await {
        Ok(Ok(Ok(h))) => h,
        Ok(Ok(Err(e))) => return Err(e),
        Ok(Err(_)) => return Err("连接断开了".into()),
        Err(_) => {
            t.cancel(id);
            return Err("代理程序没有及时响应".into());
        }
    };
    let mut out = Vec::new();
    let collect = async {
        while let Some(chunk) = body_rx.recv().await {
            match chunk {
                Ok(b) => {
                    out.extend_from_slice(&b);
                    if out.len() > 4 << 20 {
                        return Err("日志太长".to_string());
                    }
                }
                Err(e) => return Err(e.to_string()),
            }
        }
        Ok(())
    };
    let collected: Result<(), String> = match tokio::time::timeout(Duration::from_secs(15), collect).await {
        Ok(r) => r,
        Err(_) => Err("代理程序没有及时响应".into()),
    };
    if collected.is_err() {
        t.cancel(id);
    }
    collected?;
    if !(200..300).contains(&head.status) {
        return Err(format!("HTTP {}", head.status));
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
mod tests {
    use super::*;

    fn obj(v: Value) -> Map<String, Value> {
        v.as_object().cloned().unwrap()
    }

    #[test]
    fn equal_settings_do_not_differ() {
        let a = obj(json!({ "n": 1, "s": "x" }));
        assert!(!settings_differ(&a, &a.clone()));
        assert!(!settings_differ(&Map::new(), &Map::new()));
    }

    #[test]
    fn a_changed_setting_differs() {
        let now = obj(json!({ "n": 2, "s": "x" }));
        let deployed = obj(json!({ "n": 1, "s": "x" }));
        assert!(settings_differ(&now, &deployed));
    }

    #[test]
    fn a_setting_the_deployment_lacks_differs() {
        let now = obj(json!({ "n": 1, "new": true }));
        let deployed = obj(json!({ "n": 1 }));
        assert!(settings_differ(&now, &deployed));
    }

    #[test]
    fn a_setting_only_the_deployment_has_is_ignored() {
        let now = obj(json!({ "n": 1 }));
        let deployed = obj(json!({ "n": 1, "gone": "x" }));
        assert!(!settings_differ(&now, &deployed));
    }

    #[test]
    fn only_ready_connected_deployments_of_the_plugin_serve() {
        assert!(is_serving(Phase::Ready, true, "a", None));
        assert!(is_serving(Phase::Ready, true, "a", Some("a")));
        assert!(!is_serving(Phase::Ready, true, "a", Some("b")));
        assert!(!is_serving(Phase::Ready, false, "a", None));
        assert!(!is_serving(Phase::Deploying, true, "a", None));
        assert!(!is_serving(Phase::Failed, true, "a", None));
    }

    /// The page sees what the plugin set in its env, never the panel's CG_* names or tokens.
    #[test]
    fn the_page_env_is_the_plugin_env() {
        let frozen = json!({ "env": {
            "CG_GPU": "GPU L4", "CG_VRAM_GB": "22.5", "CG_SET_MODEL": "x",
            "HF_TOKEN": "hf_x", "CIVITAI_TOKEN": "c_x",
            "COMFY_DIR": "/content/ComfyUI", "MOSS_DIT": "a.safetensors", "MOSS_EDIT_LORA": "e.safetensors"
        }});
        let env = page_env(&frozen);
        let names: Vec<&str> = env.keys().map(String::as_str).collect();
        assert_eq!(names, ["COMFY_DIR", "MOSS_DIT", "MOSS_EDIT_LORA"]);
        assert_eq!(env["MOSS_EDIT_LORA"], "e.safetensors");
        assert!(page_env(&json!({})).is_empty());
    }

    #[test]
    fn a_deployment_is_changed_when_its_plugin_changed_for_machines() {
        let now = plugins::Sigs { package: "p2".into(), machine: "m2".into(), machine_before: "b2".into() };
        assert!(!deployment_changed(&now, "p1", "m2"), "another package, the same for machines");
        assert!(!deployment_changed(&now, "p1", "b2"), "recorded by a panel from before README.md was left out");
        assert!(deployment_changed(&now, "p2", "m1"));
        // recorded before there was a machine signature: the whole package
        assert!(!deployment_changed(&now, "p2", ""));
        assert!(deployment_changed(&now, "p1", ""));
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
        assert!(labelable(&h(&[("Content-Type", "text/html; charset=utf-8"), ("Content-Length", "1024")])));
        assert!(labelable(&h(&[("content-type", "TEXT/HTML"), ("content-length", "10"), ("content-encoding", "identity")])));
        // compressed, of unknown size, too large, or not a page
        assert!(!labelable(&h(&[("Content-Type", "text/html"), ("Content-Length", "1024"), ("Content-Encoding", "gzip")])));
        assert!(!labelable(&h(&[("Content-Type", "text/html")])));
        assert!(!labelable(&h(&[("Content-Type", "text/html"), ("Content-Length", "99999999")])));
        assert!(!labelable(&h(&[("Content-Type", "application/json"), ("Content-Length", "10")])));
    }
}
