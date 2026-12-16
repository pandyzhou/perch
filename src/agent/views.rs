//! Read-only views of deployments for the panel, event stream and inference routing.

use std::collections::{BTreeMap, HashMap};

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::{plugins, state::{Acct, AppState}};
use super::{instances::{Instance, MachineAgent, Phase}, AGENT_VERSION};

const VIEW_LOG_LINES: usize = 40;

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
    /// Relative to workflows/, from the same frozen deployment as started_at.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comfy_workflow: Option<String>,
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
pub(super) fn page_url(account: &str, session: &str, plugin: &str, path: &str) -> String {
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
    let (target, path) = i.page_target();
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
        url: path.map(|p| page_url(account, session, target, p)),
        comfy_workflow: i.comfy_workflow().map(str::to_string),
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
pub(super) fn machine_vram(acct: &Acct, session: &str, label: &str) -> (Option<f64>, Option<&'static str>) {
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
                            .map(|i| instance_view(acct.id(), &held.name, i, m.connected(i), &sigs, &now_settings))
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
                if !is_serving(i.phase, m.connected(i), &i.plugin, plugin) {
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

pub(super) fn push_instance(acct: &Acct, session: &str, plugin: &str) {
    let sigs = plugins::signatures(&acct.app);
    let now_settings = settings_by_plugin(&acct.app, &sigs);
    let state = {
        let map = acct.rt.agents.lock().unwrap();
        map.get(session).and_then(|m| {
            m.instances
                .get(plugin)
                .map(|i| instance_view(acct.id(), session, i, m.connected(i), &sigs, &now_settings))
        })
    };
    let payload = json!({ "account": acct.id(), "session": session, "plugin": plugin, "state": state });
    let _ = acct.app.events.send(("instance".into(), payload.to_string()));
}

/// An instance event for every instance of a machine (their `connected` flag follows the agent).
pub(super) fn push_all_instances(acct: &Acct, session: &str) {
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
pub(super) fn push_plugin_instances(app: &AppState, plugin: &str) {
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

pub(super) fn push_agent(acct: &Acct, session: &str) {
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
pub(super) fn running_anywhere(app: &AppState, plugin: &str) -> bool {
    app.all_accts().iter().any(|a| a.rt.agents.lock().unwrap().values().any(|m| m.instances.contains_key(plugin)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn obj(v: Value) -> Map<String, Value> {
        v.as_object().cloned().unwrap()
    }

    #[test]
    fn the_shared_entry_and_workflow_come_from_the_frozen_deployment() {
        let app = AppState::new(Default::default(), Default::default(), String::new(), String::new());
        let acct = app.default_acct();
        let saved = json!({"session":"gpu", "token_hash":"fixture", "instances":[
            {"plugin":"shared-test", "nonce":"new", "started_at":42,
             "config":{"runtime":"comfyui", "workflow":"folder/design.json"}},
            {"plugin":"moss-image", "nonce":"old", "web_path":"/", "config":{"start":"bash start.sh"}}
        ]});
        crate::agent::restore_entry(&acct, serde_json::from_value(saved).unwrap());
        let map = acct.rt.agents.lock().unwrap();
        let view = |plugin: &str| {
            let i = &map["gpu"].instances[plugin];
            json!(instance_view("account", "gpu", i, false, &HashMap::new(), &HashMap::new()))
        };
        let shared = view("shared-test");
        assert_eq!(shared["url"], "/p/account/gpu/_comfy/");
        assert_eq!(shared["comfy_workflow"], "folder/design.json");
        assert_eq!(shared["started_at"], 42);
        let legacy = view("moss-image");
        assert_eq!(legacy["url"], "/p/account/gpu/moss-image/");
        assert!(legacy.get("comfy_workflow").is_none());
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
}
