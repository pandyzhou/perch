//! Coordinate catalog writes, machine deployments and the agent's desired state.
//! Catalog operations refresh views; only live changes update an existing deployment.

use std::{collections::BTreeMap, sync::Arc, time::Duration};

use serde_json::{json, Map, Value};

use crate::{auth, config::ExtraModel, grabber, plugins, state::{Acct, AppState}};
use super::{
    instances::{announce_event, push_line, Instance, MachineAgent, Phase},
    transport::Tunnel,
    views::{machine_vram, push_agent, push_all_instances, push_instance, push_plugin_instances, running_anywhere},
    AGENT_PY, AGENT_VERSION, CG_PY, COMFY_SETUP_PY,
};

// Notify only after a successful write, even if the HTTP caller has disconnected
// during a blocking install. Re-reading files never changes a running plan.
fn catalog_changed(app: &AppState, id: &str) {
    push_plugin_instances(app, id);
    plugins::push(app);
}

pub(crate) fn install_zip(app: &AppState, bytes: &[u8], overwrite: bool) -> Result<plugins::Installation, plugins::InstallError> {
    let installed = plugins::install_zip(app, bytes, overwrite)?;
    catalog_changed(app, &installed.id);
    Ok(installed)
}

pub(crate) fn install_builtin(app: &AppState, id: &str) -> Result<String, String> {
    let version = plugins::install_builtin(app, id)?;
    catalog_changed(app, id);
    Ok(version)
}

pub(crate) fn write_file(app: &AppState, id: &str, path: &str, body: &[u8]) -> Result<(), plugins::SaveError> {
    plugins::write_file(app, id, path, body)?;
    catalog_changed(app, id);
    Ok(())
}

pub(crate) fn delete_file(app: &AppState, id: &str, path: &str) -> Result<(), String> {
    plugins::delete_file(app, id, path)?;
    catalog_changed(app, id);
    Ok(())
}

pub(crate) enum ChangeError {
    Deployed,
    Invalid(String),
}

fn require_stopped(app: &AppState, id: &str) -> Result<(), ChangeError> {
    if running_anywhere(app, id) {
        return Err(ChangeError::Deployed);
    }
    Ok(())
}

pub(crate) fn set_enabled(app: &AppState, id: &str, enabled: bool) -> Result<(), ChangeError> {
    require_stopped(app, id)?;
    plugins::set_enabled(app, id, enabled).map_err(ChangeError::Invalid)?;
    plugins::push(app);
    Ok(())
}

pub(crate) fn delete_plugin(app: &AppState, id: &str) -> Result<String, ChangeError> {
    require_stopped(app, id)?;
    let name = plugins::get(app, id).map(|i| i.name()).unwrap_or_else(|| id.to_string());
    plugins::delete_plugin(app, id).map_err(ChangeError::Invalid)?;
    catalog_changed(app, id);
    Ok(name)
}

pub(crate) fn put_settings(app: &AppState, id: &str, values: Map<String, Value>) -> Result<(), String> {
    if plugins::put_settings(app, id, values)? {
        live_changed(app, id);
    }
    plugins::push(app);
    Ok(())
}

pub(crate) async fn add_model(app: &AppState, id: &str, setting: &str, url: &str, folder: &str) -> Result<ExtraModel, String> {
    let model = plugins::add_model(app, id, setting, url, folder).await?;
    live_changed(app, id);
    plugins::push(app);
    Ok(model)
}

pub(crate) fn remove_model(app: &AppState, id: &str, setting: &str, mid: &str) -> Result<bool, String> {
    let removed = plugins::remove_model(app, id, setting, mid)?;
    if removed {
        live_changed(app, id);
        plugins::push(app);
    }
    Ok(removed)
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
    /// Start (or update) the agent using the token reserved under the agent lock.
    Start(Startup),
}

/// Transient state for one exec. Only a redeploy that initiated the update
/// may roll back, and only while its own replacement nonce is still current.
struct Startup {
    token: String,
    previous: Option<Arc<Tunnel>>,
    pending_before: BTreeMap<String, String>,
    rollback: Option<(Box<Instance>, String)>,
}

impl Startup {
    fn reserve(m: &mut MachineAgent, redeploy: Option<(&str, &str)>) -> Self {
        m.installing = true;
        m.fallback = false;
        let token = match &m.token {
            Some(token) => token.clone(),
            None => {
                let token = auth::random_token(40);
                if m.old_hash.is_none() {
                    m.old_hash = m.token_hash.take();
                }
                m.token_hash = Some(auth::sha256_hex(token.as_bytes()));
                m.token = Some(token.clone());
                token
            }
        };
        let pending_before = m.instances.iter().filter(|(_, i)| i.phase == Phase::Deploying)
            .map(|(id, i)| (id.clone(), i.nonce.clone())).collect();
        let rollback = redeploy.and_then(|(plugin, nonce)| {
            let old = m.instances.get(plugin).filter(|i| i.phase == Phase::Ready)?;
            Some((Box::new(old.clone()), nonce.to_string()))
        });
        Self { token, previous: m.tunnel.clone(), pending_before, rollback }
    }

    fn finish(self, m: &mut MachineAgent, outcome: &mut Result<(), String>) -> Vec<String> {
        // A successful hello from the replacement is stronger evidence than
        // the CLI timing out. An old socket, even with a reused token, isn't.
        if m.tunnel.as_ref().is_some_and(|t| {
            self.previous.as_ref().is_none_or(|before| !Arc::ptr_eq(before, t))
                && m.token_hash.as_deref() == Some(t.token_hash())
                && m.version.as_deref() == Some(AGENT_VERSION.as_str())
        }) {
            *outcome = Ok(());
        }
        let touched = m.startup_result(outcome, &self.pending_before);
        if let Err(error) = outcome {
            // A lost CLI reply does not mean the detached agent failed to start.
            // Its first authenticated request (or just hello) may still be in flight.
            m.fallback = m.old_hash.is_some();
            if let Some((mut prior, nonce)) = self.rollback {
                if let Some(current) = m.instances.get_mut(&prior.plugin).filter(|i| i.nonce == nonce && i.phase == Phase::Failed) {
                    push_line(&mut prior, format!("代理程序更新失败，保留原部署：{error}"));
                    *current = *prior;
                }
            }
        }
        touched
    }
}

/// Deploy a plugin on a held machine (a redeploy when it runs there already).
pub fn deploy(acct: &Acct, session: &str, plugin: &str, variant: Option<&str>) -> Result<String, String> {
    let held = acct.status().machine(session).cloned().ok_or_else(|| format!("这个账号没有持有机器 {session}"))?;
    let installed = plugins::get(&acct.app, plugin).ok_or("这个插件没有安装")?;
    let (vram, _) = machine_vram(acct, session, &held.label);
    let nonce = auth::random_token(16).to_lowercase();
    let cfg = acct.app.plugin_config(plugin);
    let plan = plugins::plan(&cfg, &installed, variant, &held.label, vram, &nonce)?;
    let base = public_base(&acct.app)?;
    let line = if plan.variant_name.is_empty() {
        format!("开始部署「{}」", plan.name)
    } else {
        format!("开始部署「{}」（{}）", plan.name, plan.variant_name)
    };
    let name = plan.name.clone();
    let reach = {
        let mut map = acct.rt.agents.lock().unwrap();
        let m = map.entry(session.to_string()).or_default();
        let reach = if m.installing {
            Reach::Wait
        } else if m.tunnel.is_some() && m.version.as_deref() == Some(AGENT_VERSION.as_str())
            && accepts_plan(&plan.frozen, m.comfy_runtime) {
            Reach::Want
        } else {
            Reach::Start(Startup::reserve(m, Some((plugin, &nonce))))
        };
        m.replace(plugin, plan, nonce, line.clone());
        reach
    };
    let saved = acct.persist_runtime(session, "部署插件");
    push_instance(acct, session, plugin);
    acct.log("info", format!("{session}：{line}"));
    match reach {
        Reach::Want => send_want(acct, session),
        Reach::Wait => {}
        Reach::Start(startup) => start_agent(acct, session, &base, startup),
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
    let base = public_base(&acct.app)?;
    let startup = {
        let mut map = acct.rt.agents.lock().unwrap();
        let m = map.entry(session.to_string()).or_default();
        if m.installing {
            return Err("正在启动代理程序，请稍候".into());
        }
        Startup::reserve(m, None)
    };
    let saved = acct.persist_runtime(session, "启动代理程序");
    start_agent(acct, session, &base, startup);
    let msg = saved.message(format!("正在重启 {session} 上的代理程序"));
    acct.log("info", &msg);
    Ok(msg)
}

/// Start the agent on a machine through `colab exec`. It gets `want` once it connects.
fn start_agent(acct: &Acct, session: &str, base: &str, startup: Startup) {
    push_agent(acct, session);
    let cfg = json!({ "url": base, "token": startup.token, "session": session, "version": AGENT_VERSION.as_str() }).to_string();
    let (acct, session) = (acct.clone(), session.to_string());
    tokio::spawn(async move {
        let code = install_code(&cfg);
        let mut outcome = match grabber::exec_on_machine(&acct, &session, code, Duration::from_secs(120), None).await {
            Ok(out) if out.ok() && out.stdout.contains("AGENT_STARTED") => Ok(()),
            Ok(out) => Err(out.summary()),
            Err(e) => Err(format!("{e:#}")),
        };
        let touched = {
            let mut map = acct.rt.agents.lock().unwrap();
            let Some(m) = map.get_mut(&session).filter(|m| m.token.as_ref() == Some(&startup.token)) else { return };
            startup.finish(m, &mut outcome)
        };
        // A hello or a stop can arrive before the command completes. Flush
        // the latest snapshot even if only the original agent is reachable.
        send_want(&acct, &session);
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
}

/// A held machine went away (released, lost or removed from the panel): its agent state and
/// deployments go, the agent is told to stop everything and the tunnel is shut down. Its token
/// is no longer accepted, so an agent that reconnects gets 401 and stops too.
pub fn forget_machine(acct: &Acct, session: &str) {
    let Some(m) = acct.rt.agents.lock().unwrap().remove(session) else { return };
    if let Some(t) = &m.tunnel {
        t.stop_agent();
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
    for path, text in ((root + '/colab_grabber_agent.py', {agent}), (root + '/lib/cg.py', {cg}),
                       (root + '/lib/comfy_setup.py', {comfy})):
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
        comfy = q(COMFY_SETUP_PY),
        cfg = q(cfg),
    )
}

/// An agent without shared-runtime support would interpret a missing start
/// command as a normal deployment. Legacy plans keep their original semantics.
fn accepts_plan(frozen: &Value, comfy_runtime: bool) -> bool {
    comfy_runtime || frozen.get("runtime").and_then(Value::as_str) != Some(plugins::COMFY_RUNTIME)
}

/// Tell the machine's agent which deployments it should run.
fn send_want(acct: &Acct, session: &str) {
    let tokens = acct.app.tokens();
    let cfgs = acct.app.plugin_configs();
    let none = Map::new();
    let map = acct.rt.agents.lock().unwrap();
    let Some(m) = map.get(session) else { return };
    let Some(tunnel) = &m.tunnel else { return };
    if m.installing || m.version.is_none() || m.active_hash() != Some(tunnel.token_hash()) {
        return;
    }
    let list: Vec<Value> = m.instances.values()
        .filter(|i| i.phase != Phase::Failed && accepts_plan(&i.frozen, m.comfy_runtime))
        .map(|i| {
            let settings = cfgs.get(&i.plugin).map(|c| &c.settings).unwrap_or(&none);
            plugins::wire(&i.frozen, &i.tokens, &i.secrets, settings, &tokens)
        })
        .collect();
    // control only enqueues a frame. Queue it under the snapshot lock so a
    // concurrent stop or redeploy can never be overtaken by this older want.
    tunnel.control(&json!({ "op": "want", "instances": list }));
}

/// A plugin's live settings or extra models changed: every running deployment gets them at once.
fn live_changed(app: &AppState, plugin: &str) {
    let Some(inst) = plugins::get(app, plugin) else { return };
    let Some(live) = plugins::live_part(&app.plugin_config(plugin), &inst) else { return };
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

pub(super) fn on_control(acct: &Acct, session: &str, tunnel: &Arc<Tunnel>, msg: &Value) {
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
    let announce = {
        let mut map = acct.rt.agents.lock().unwrap();
        let Some(m) = map.get_mut(session) else { return };
        let comfy_runtime = msg.get("comfy_runtime").and_then(Value::as_bool) == Some(true);
        if !m.hello(tunnel, version.clone(), comfy_runtime) {
            return;
        }
        m.reconcile(services)
    };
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{agent::{persist_entries, restore_entry, transport::tests::test_tunnel}, config::AppConfig};

    #[test]
    fn only_the_replacement_hello_with_the_current_token_overrules_a_cli_timeout() {
        for (replaced, current_token, hello) in [(true, true, true), (true, false, true), (false, true, true), (true, true, false)] {
            let (before, _) = test_tunnel();
            let mut m = MachineAgent {
                token: Some("reused".into()), token_hash: Some(if current_token { "" } else { "other" }.into()),
                tunnel: Some(before), ..Default::default()
            };
            let startup = Startup::reserve(&mut m, None);
            if replaced {
                m.tunnel = Some(test_tunnel().0);
            }
            if hello {
                m.version = Some(AGENT_VERSION.to_string());
            }
            let mut outcome = Err("timeout".into());
            startup.finish(&mut m, &mut outcome);
            assert_eq!(outcome.is_ok(), replaced && current_token && hello);
            assert!(!m.installing);
        }
    }

    #[test]
    fn a_cli_failure_does_not_revoke_a_late_replacement_after_panel_restart() {
        use axum::http::{header, HeaderMap};
        use crate::agent::{by_token, transport::tests::test_tunnel_with_hash};

        for (old_connected, upgraded) in [(true, false), (false, false), (false, true)] {
            let app = AppState::new(Default::default(), AppConfig::default(), String::new(), String::new());
            let acct = app.default_acct();
            let accepted = |token: &str| {
                let mut headers = HeaderMap::new();
                headers.insert(header::AUTHORIZATION, format!("Bearer {token}").parse().unwrap());
                by_token(&app, &headers).is_some()
            };
            let old_hash = auth::sha256_hex(b"previous");
            let (old, _) = test_tunnel_with_hash(&old_hash);
            let mut m = MachineAgent { token_hash: Some(old_hash.clone()), tunnel: Some(old.clone()), ..Default::default() };
            let startup = Startup::reserve(&mut m, None);
            let token = startup.token.clone();
            let hash = auth::sha256_hex(token.as_bytes());
            let (new, mut rx) = test_tunnel_with_hash(&hash);
            // The old socket can still be present, both gone, or the new socket waiting for hello.
            if old_connected {
                assert!(m.hello(&old, "legacy".into(), false));
                assert_eq!(m.active_hash(), Some(hash.as_str()));
            } else {
                m.tunnel = upgraded.then(|| new.clone());
            }
            let mut outcome = Err("timeout".into());
            startup.finish(&mut m, &mut outcome);
            assert!(outcome.is_err());
            assert!(m.accepts_tunnel(&hash));
            acct.rt.agents.lock().unwrap().insert("gpu".into(), m);
            assert!(accepted("previous") && accepted(&token));
            let persisted = if old_connected { old_hash.as_str() } else { hash.as_str() };
            assert_eq!(persist_entries(&acct.rt)[0].token_hash, persisted);
            {
                let mut map = acct.rt.agents.lock().unwrap();
                let m = map.get_mut("gpu").unwrap();
                m.tunnel = Some(new.clone());
                assert!(!m.accepts_tunnel(&old_hash));
                assert!(!m.hello(&old, "legacy".into(), false));
                assert!(m.hello(&new, AGENT_VERSION.to_string(), true));
            }
            assert!(!accepted("previous") && accepted(&token));
            assert_eq!(persist_entries(&acct.rt)[0].token_hash, hash);
            send_want(&acct, "gpu");
            assert!(rx.try_recv().is_ok());
        }
    }

    #[test]
    fn failed_update_flushes_stops_to_the_old_agent_but_not_a_failed_or_superseded_plan() {
        use axum::extract::ws::Message;
        for replacement in [Some("attempt"), Some("newer"), None] {
            let app = AppState::new(Default::default(), AppConfig::default(), String::new(), String::new());
            let acct = app.default_acct();
            let saved = json!({"session":"gpu", "token_hash":"", "instances":[
                {"plugin":"art", "nonce":"old", "ready":true, "config":{"plugin":"art", "nonce":"old"}},
                {"plugin":"stopped", "nonce":"s", "ready":true, "config":{"plugin":"stopped"}},
                {"plugin":"failed", "nonce":"f", "failed":"bad", "config":{"plugin":"failed"}}
            ]});
            restore_entry(&acct, serde_json::from_value(saved).unwrap());
            let (old, mut rx) = test_tunnel();
            let startup = {
                let mut map = acct.rt.agents.lock().unwrap();
                let m = map.get_mut("gpu").unwrap();
                m.tunnel = Some(old);
                m.version = Some("legacy".into());
                let startup = Startup::reserve(m, Some(("art", "attempt")));
                m.instances.remove("stopped");
                if let Some(nonce) = replacement {
                    let i = m.instances.get_mut("art").unwrap();
                    i.nonce = nonce.into();
                    i.phase = Phase::Deploying;
                    i.frozen = json!({"plugin":"art", "nonce":nonce, "runtime":"comfyui"});
                } else {
                    m.instances.remove("art");
                }
                startup
            };
            send_want(&acct, "gpu");
            assert!(rx.try_recv().is_err());
            {
                let mut map = acct.rt.agents.lock().unwrap();
                let m = map.get_mut("gpu").unwrap();
                startup.finish(m, &mut Err("timeout".into()));
                assert_eq!(m.active_hash(), Some(""));
                let expected = replacement.map(|n| if n == "attempt" { "old" } else { n });
                assert_eq!(m.instances.get("art").map(|i| i.nonce.as_str()), expected);
            }
            send_want(&acct, "gpu");
            let Message::Binary(frame) = rx.try_recv().unwrap() else { panic!("missing want") };
            let sent: Value = serde_json::from_slice(&frame[5..]).unwrap();
            let expected = if replacement == Some("attempt") { json!([{"plugin":"art", "nonce":"old"}]) } else { json!([]) };
            assert_eq!(sent["instances"], expected);
        }
    }

    #[test]
    fn only_a_capable_agent_gets_the_new_shared_plan() {
        let legacy = json!({"plugin":"moss-image", "start":"python main.py"});
        let shared = json!({"plugin":"moss-image", "runtime":"comfyui", "workflow":"example.json"});
        assert!(accepts_plan(&legacy, false));
        assert!(accepts_plan(&legacy, true));
        assert!(!accepts_plan(&shared, false));
        assert!(accepts_plan(&shared, true));
    }

    #[test]
    fn only_machine_edits_mark_a_deployment_changed_and_neither_redeploys_it() {
        let dir = std::env::temp_dir().join(format!("cg-reload-{}", auth::random_token(12)));
        let id = "llama-chat";
        let root = plugins::plugins_root(&dir).join(id);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("plugin.yaml"), include_str!("../../plugins/llama-chat/plugin.yaml")).unwrap();
        std::fs::write(root.join("build.js"), b"// original").unwrap();
        let app = AppState::new(dir.clone(), AppConfig::default(), String::new(), String::new());
        plugins::load_all(&app);
        let plugin = plugins::get(&app, id).unwrap();
        assert!(plugin.valid().is_some());
        let acct = app.default_acct();
        let persisted = json!({"session":"gpu", "token_hash":"fixture", "instances":[{
            "plugin":id, "nonce":"n1", "ready":true, "package":plugin.sig, "machine_sig":plugin.machine_sig,
            "config":{"plugin":id, "nonce":"n1"}
        }]});
        restore_entry(&acct, serde_json::from_value(persisted).unwrap());
        let mut events = app.events.subscribe();
        assert!(matches!(set_enabled(&app, id, false), Err(ChangeError::Deployed)));
        assert!(matches!(delete_plugin(&app, id), Err(ChangeError::Deployed)));
        assert!(write_file(&app, id, "plugin.yaml", b"[").is_err());
        assert!(events.try_recv().is_err());
        for (path, changed) in [("build.js", false), ("start.py", true)] {
            assert!(write_file(&app, id, path, b"# edited").is_ok());
            let (kind, data) = events.try_recv().unwrap();
            assert_eq!(kind, "instance");
            let event: Value = serde_json::from_str(&data).unwrap();
            assert_eq!(event["state"]["changed"], changed);
            assert_eq!(event["state"]["phase"], "ready");
            assert_eq!(events.try_recv().unwrap().0, "plugins");
            assert!(events.try_recv().is_err());
            assert_eq!(persist_entries(&acct.rt)[0].instances[0].nonce, "n1");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
