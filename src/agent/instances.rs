//! One machine's deployments. A nonce identifies a deployment across reconnects and panel restarts.

use std::{collections::{BTreeMap, VecDeque}, sync::Arc};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{library, plugins, state::{now_ms, AccountRt, Acct}};
use super::{transport::Tunnel, views::{page_url, push_instance}};

const LOG_LINES: usize = 200;
const STEP_WAIT: &str = "等待代理程序";
const STEP_RUNNING: &str = "运行中";

// ---------- state ----------

#[derive(Clone, Copy, Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Deploying,
    Ready,
    Failed,
}

/// One plugin deployed on a machine. A stopped one is removed.
#[derive(Clone)]
pub struct Instance {
    pub(super) plugin: String,
    pub(super) name: String,
    pub(super) variant: String,
    pub(super) variant_name: String,
    pub(super) vram_gb: f64,
    pub(super) nonce: String,
    pub(super) phase: Phase,
    pub(super) step: String,
    pub(super) progress: Option<f64>,
    pub(super) error: Option<String>,
    pub(super) started_at: i64,
    pub(super) ready_at: Option<i64>,
    pub(super) log: VecDeque<(i64, String)>,
    /// Signature of the package deployed.
    pub(super) package: String,
    /// Its machine part (no page, no build file); empty for deployments made before it was
    /// recorded, which compare the whole package instead.
    pub(super) machine_sig: String,
    /// Version of the service's static files mirrored on the panel.
    pub(super) static_version: Option<String>,
    /// Where the plugin's own page starts, when it has one.
    pub(super) web_path: Option<String>,
    pub(super) mirror: bool,
    pub(super) mirror_skip: Vec<String>,
    /// The deployment as resolved, without secrets (`plugins::wire` adds them when sending).
    pub(super) frozen: Value,
    pub(super) tokens: Vec<String>,
    pub(super) secrets: Vec<String>,
    /// "Ready" (or "failed") was announced for this deployment.
    notified: bool,
    /// The output namespace lives only for this deployment, never in the snapshot.
    pub(super) outputs: Arc<library::OutputNames>,
}

impl Instance {
    /// Use the deployed plan, not the installed manifest: upgrades must not move live services.
    pub(super) fn shared_comfy(&self) -> bool {
        self.frozen.get("runtime").and_then(Value::as_str) == Some(plugins::COMFY_RUNTIME)
    }

    pub(super) fn comfy_workflow(&self) -> Option<&str> {
        if !self.shared_comfy() {
            return None;
        }
        self.frozen.get("workflow")?.as_str()
    }

    pub(super) fn page_target(&self) -> (&str, Option<&str>) {
        if self.comfy_workflow().is_some() {
            (plugins::COMFY_ALIAS, Some("/"))
        } else {
            (&self.plugin, self.web_path.as_deref())
        }
    }
}

/// The agent of one held machine and the plugins deployed there.
#[derive(Default)]
pub struct MachineAgent {
    /// The machine token, while the panel knows it (not after a restart of the panel).
    pub(super) token: Option<String>,
    pub(super) token_hash: Option<String>,
    /// The token of the agent being replaced: still accepted until the new agent says hello.
    pub(super) old_hash: Option<String>,
    /// After a failed exec the old agent may receive `want` again, without revoking the new token.
    pub(super) fallback: bool,
    /// The `colab exec` that starts the agent is running.
    pub(super) installing: bool,
    /// The version the agent said in its hello.
    pub(super) version: Option<String>,
    /// Capability of this tunnel only; an older agent must not serve shared deployments.
    pub(super) comfy_runtime: bool,
    pub(super) tunnel: Option<Arc<Tunnel>>,
    /// Plugin id -> its deployment.
    pub(super) instances: BTreeMap<String, Instance>,
}

fn push_into(log: &mut VecDeque<(i64, String)>, line: String) {
    log.push_back((now_ms(), line));
    while log.len() > LOG_LINES {
        log.pop_front();
    }
}

pub(super) fn push_line(i: &mut Instance, line: String) {
    push_into(&mut i.log, line);
}

pub(super) fn last_line(text: Option<&str>) -> String {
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
                token_hash: m.active_hash()?.to_string(),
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
                outputs: Default::default(),
            },
        );
    }
}

impl MachineAgent {
    /// The hash to persist and send `want` to. Fall back only if the old agent
    /// is actually connected; a late replacement can still authenticate.
    pub(super) fn active_hash(&self) -> Option<&str> {
        if self.fallback && self.tunnel.as_ref().is_some_and(|t| self.old_hash.as_deref() == Some(t.token_hash())) {
            self.old_hash.as_deref()
        } else {
            self.token_hash.as_deref()
        }
    }

    /// Authentication precedes the WS upgrade. A delayed old upgrade must
    /// neither evict the replacement (even before hello) nor revive a retired token.
    pub(super) fn accepts_tunnel(&self, hash: &str) -> bool {
        self.token_hash.as_deref() == Some(hash) || (self.old_hash.as_deref() == Some(hash)
            && self.tunnel.as_ref().is_none_or(|t| t.token_hash() == hash))
    }

    pub(super) fn hello(&mut self, tunnel: &Arc<Tunnel>, version: String, comfy_runtime: bool) -> bool {
        if !self.tunnel.as_ref().is_some_and(|t| Arc::ptr_eq(t, tunnel)) {
            return false;
        }
        if self.token_hash.as_deref() == Some(tunnel.token_hash()) {
            self.old_hash = None;
            self.fallback = false;
        }
        self.version = Some(version);
        self.comfy_runtime = comfy_runtime;
        true
    }

    pub(super) fn connected(&self, inst: &Instance) -> bool {
        self.tunnel.is_some() && (!inst.shared_comfy() || (self.comfy_runtime && inst.comfy_workflow().is_some()))
    }

    /// Reports and reconnects may arrive after a newer deployment has replaced this one.
    fn current(&mut self, plugin: &str, nonce: &str) -> Option<&mut Instance> {
        self.instances.get_mut(plugin).filter(|inst| inst.nonce == nonce)
    }

    /// A redeploy keeps the old log, but starts a fresh deployment and output namespace.
    pub(super) fn replace(&mut self, plugin: &str, plan: plugins::Plan, nonce: String, line: String) {
        let old = self.instances.remove(plugin);
        // The browser identifies a deployment by plugin and started_at, including
        // two rapid redeploys within the same millisecond.
        let now = now_ms();
        let started_at = old.as_ref().map_or(now, |i| now.max(i.started_at.saturating_add(1)));
        let mut log = old.map(|i| i.log).unwrap_or_default();
        push_into(&mut log, line);
        self.instances.insert(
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
                started_at,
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
                outputs: Default::default(),
            },
        );
    }

    pub(super) fn startup_result(&mut self, outcome: &Result<(), String>, pending_before: &BTreeMap<String, String>) -> Vec<String> {
        self.installing = false;
        let mut touched = Vec::new();
        for (id, inst) in self.instances.iter_mut().filter(|entry| entry.1.phase == Phase::Deploying) {
            // An earlier deployment may still be progressing on the previous agent.
            if pending_before.get(id) == Some(&inst.nonce) {
                continue;
            }
            match outcome {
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
    }

    pub(super) fn reconcile(&mut self, services: Vec<(String, String, String)>) -> Vec<Notice> {
        let mut announce = Vec::new();
        let comfy_runtime = self.comfy_runtime;
        if comfy_runtime {
            // A saved ready flag is not evidence that this agent adopted the service.
            // Keep its deployment identity and notification history while waiting for want.
            for inst in self.instances.values_mut().filter(|i| i.phase == Phase::Ready && i.shared_comfy()) {
                if !services.iter().any(|(id, nonce, phase)| id == &inst.plugin && nonce == &inst.nonce && phase == "ready") {
                    inst.phase = Phase::Deploying;
                    inst.step = "等待代理程序接管共享 ComfyUI".into();
                    inst.progress = None;
                }
            }
        }
        for (plugin, nonce, phase) in services {
            let Some(inst) = self.current(&plugin, &nonce) else { continue };
            if !comfy_runtime && inst.shared_comfy() {
                continue;
            }
            match phase.as_str() {
                "ready" if inst.phase != Phase::Ready => {
                    if mark_ready(inst) {
                        let (target, path) = inst.page_target();
                        announce.push((target.into(), inst.name.clone(), path.map(str::to_string), Announce::Ready));
                    }
                }
                "ready" => inst.step = STEP_RUNNING.into(),
                "failed" if inst.phase != Phase::Failed => {
                    inst.phase = Phase::Failed;
                    inst.error = Some("部署失败（详情见机器上的日志）".into());
                    if inst.shared_comfy() {
                        inst.step = "部署失败".into();
                        inst.progress = None;
                    }
                    if !inst.notified {
                        inst.notified = true;
                        announce.push((plugin, inst.name.clone(), None, Announce::Failed("详情见机器上的日志".into())));
                    }
                }
                _ => continue,
            }
        }
        announce
    }
}

pub(super) type Notice = (String, String, Option<String>, Announce);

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

pub(super) enum Announce {
    Ready,
    Failed(String),
}

/// A report of a deployment's progress. One with another nonce than the deployment's is ignored.
pub fn agent_status(acct: &Acct, session: &str, s: AgentStatus) {
    let (announce, phase_changed, name, target, web_path) = {
        let mut map = acct.rt.agents.lock().unwrap();
        let Some(machine) = map.get_mut(session) else { return };
        let comfy_runtime = machine.comfy_runtime;
        let Some(inst) = machine.current(&s.plugin, &s.nonce) else { return };
        if !comfy_runtime && inst.shared_comfy() && s.phase.as_deref() == Some("ready") {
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
            // Older agents also report a stop when a failed worker leaves want.
            Some("stopped") if inst.phase != Phase::Failed => {
                inst.phase = Phase::Failed;
                inst.error = Some("服务已停止".into());
                push_line(inst, "服务已停止".into());
            }
            _ => {}
        }
        let (target, path) = inst.page_target();
        (announce, inst.phase != before, inst.name.clone(), target.to_string(), path.map(str::to_string))
    };
    if phase_changed {
        acct.persist_runtime(session, "更新部署阶段");
    }
    push_instance(acct, session, &s.plugin);
    announce_event(acct, session, &target, &name, web_path.as_deref(), announce);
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

pub(super) fn announce_event(acct: &Acct, session: &str, plugin: &str, name: &str, web_path: Option<&str>, announce: Option<Announce>) {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{config::AppConfig, state::AppState};
    use serde_json::json;

    #[test]
    fn an_old_agent_cannot_announce_a_shared_deployment_as_ready() {
        let app = AppState::new(Default::default(), AppConfig::default(), String::new(), String::new());
        let acct = app.default_acct();
        let saved = json!({"session":"gpu", "token_hash":"fixture", "instances":[{
            "plugin":"art", "nonce":"new", "config":{"runtime":"comfyui", "workflow":"a.json"}
        }]});
        restore_entry(&acct, serde_json::from_value(saved).unwrap());
        let status = json!({"plugin":"art", "nonce":"new", "phase":"ready"});
        agent_status(&acct, "gpu", serde_json::from_value(status).unwrap());
        let mut map = acct.rt.agents.lock().unwrap();
        let machine = map.get_mut("gpu").unwrap();
        let hello = || vec![("art".into(), "new".into(), "ready".into())];
        assert!(machine.reconcile(hello()).is_empty());
        assert_eq!(machine.instances["art"].phase, Phase::Deploying);
        machine.comfy_runtime = true;
        let notices = machine.reconcile(hello());
        assert_eq!(notices[0].0, "_comfy");
        assert_eq!(notices[0].2.as_deref(), Some("/"));
        assert_eq!(machine.instances["art"].phase, Phase::Ready);
    }

    #[test]
    fn failed_agent_update_leaves_previous_pending_deployments_alone() {
        let app = AppState::new(Default::default(), AppConfig::default(), String::new(), String::new());
        let acct = app.default_acct();
        let saved = json!({"session":"gpu", "token_hash":"fixture", "instances":[
            {"plugin":"unchanged", "nonce":"same"}, {"plugin":"replaced", "nonce":"new"},
            {"plugin":"added", "nonce":"first"}, {"plugin":"serving", "nonce":"ok", "ready":true}
        ]});
        restore_entry(&acct, serde_json::from_value(saved).unwrap());
        let mut map = acct.rt.agents.lock().unwrap();
        let machine = map.get_mut("gpu").unwrap();
        machine.installing = true;
        let before = BTreeMap::from([
            ("unchanged".into(), "same".into()), ("replaced".into(), "old".into()), ("stopped".into(), "gone".into()),
        ]);
        let changed = machine.startup_result(&Err("offline".into()), &before);
        assert_eq!(changed, ["added", "replaced"]);
        assert!(!machine.installing);
        assert_eq!(machine.instances["unchanged"].phase, Phase::Deploying);
        assert_eq!(machine.instances["serving"].phase, Phase::Ready);
        assert_eq!(machine.instances["replaced"].nonce, "new");
        assert_eq!(machine.instances["replaced"].phase, Phase::Failed);
        assert!(!machine.instances.contains_key("stopped"));
    }

    #[test]
    fn a_shared_deployment_must_be_adopted_by_this_hello_to_stay_ready() {
        let app = AppState::new(Default::default(), AppConfig::default(), String::new(), String::new());
        let acct = app.default_acct();
        let shared = |plugin: &str| json!({
            "plugin":plugin, "nonce":"current", "ready":true, "started_at":11, "ready_at":22,
            "config":{"runtime":"comfyui", "workflow":"a.json"}
        });
        let saved = json!({"session":"gpu", "token_hash":"fixture", "instances":[
            shared("adopted"), shared("missing"), shared("stale"), shared("waiting"), shared("failed"),
            {"plugin":"legacy", "nonce":"old", "ready":true, "config":{"start":"run"}}
        ]});
        restore_entry(&acct, serde_json::from_value(saved).unwrap());
        let mut map = acct.rt.agents.lock().unwrap();
        let machine = map.get_mut("gpu").unwrap();
        machine.comfy_runtime = true;
        let report = |id: &str, nonce: &str, phase: &str| (id.to_string(), nonce.to_string(), phase.to_string());
        assert!(machine.reconcile(vec![
            report("adopted", "current", "ready"), report("stale", "old", "ready"),
            report("waiting", "current", "deploying"), report("failed", "current", "failed"),
        ]).is_empty());
        assert_eq!(machine.instances["adopted"].phase, Phase::Ready);
        for id in ["missing", "stale", "waiting"] {
            assert_eq!(machine.instances[id].phase, Phase::Deploying, "{id}");
        }
        assert_eq!(machine.instances["failed"].phase, Phase::Failed);
        assert!(machine.instances["failed"].error.is_some());
        assert!(machine.reconcile(vec![]).is_empty());
        assert_eq!(machine.instances["adopted"].phase, Phase::Deploying);
        assert_eq!(machine.instances["failed"].phase, Phase::Failed);
        assert_eq!(machine.instances["legacy"].phase, Phase::Ready);
        assert!(machine.reconcile(vec![report("stale", "current", "ready")]).is_empty());
        let recovered = &machine.instances["stale"];
        assert_eq!(recovered.phase, Phase::Ready);
        assert_eq!((recovered.started_at, recovered.ready_at), (11, Some(22)));
    }

    #[test]
    fn stale_reports_and_repeated_hello_leave_the_current_deployment_alone() {
        let dir = std::env::temp_dir().join(format!("cg-instance-{}", crate::auth::random_token(12)));
        std::fs::create_dir_all(&dir).unwrap();
        let app = AppState::new(dir.clone(), AppConfig::default(), String::new(), String::new());
        let acct = app.default_acct();
        let saved = json!({"session":"gpu", "token_hash":"fixture", "instances":[{
            "plugin":"chat", "nonce":"current", "config":{"nonce":"current", "plugin":"chat"}
        }]});
        restore_entry(&acct, serde_json::from_value(saved).unwrap());
        let mut events = app.events.subscribe();
        let stale = json!({"plugin":"chat", "nonce":"old", "phase":"failed", "step":"late", "line":"ignored"});
        agent_status(&acct, "gpu", serde_json::from_value(stale).unwrap());
        assert!(matches!(events.try_recv(), Err(tokio::sync::broadcast::error::TryRecvError::Empty)));
        let hello = |nonce: &str, phase: &str| vec![("chat".to_string(), nonce.to_string(), phase.to_string())];
        {
            let mut map = acct.rt.agents.lock().unwrap();
            let machine = map.get_mut("gpu").unwrap();
            assert!(machine.reconcile(hello("old", "ready")).is_empty());
            assert_eq!(machine.instances["chat"].phase, Phase::Deploying);
            assert_eq!(machine.reconcile(hello("current", "ready")).len(), 1);
            let before = &machine.instances["chat"];
            let (ready, log) = (before.ready_at, before.log.clone());
            assert!(machine.reconcile(hello("current", "ready")).is_empty());
            assert!(machine.reconcile(hello("old", "failed")).is_empty());
            let after = &machine.instances["chat"];
            assert_eq!(after.phase, Phase::Ready);
            assert_eq!(after.ready_at, ready);
            assert_eq!(after.log, log);
            assert_eq!(after.frozen["nonce"], "current");
        }
        let status = json!({"plugin":"chat", "nonce":"current", "phase":"failed", "error":"offline"});
        agent_status(&acct, "gpu", serde_json::from_value(status).unwrap());
        let stopped = json!({"plugin":"chat", "nonce":"current", "phase":"stopped"});
        agent_status(&acct, "gpu", serde_json::from_value(stopped).unwrap());
        let entries = persist_entries(&acct.rt);
        assert_eq!(entries[0].instances[0].failed.as_deref(), Some("offline"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
