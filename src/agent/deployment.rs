//! Coordinate catalog writes, machine deployments and the agent's desired state.
//! Catalog operations refresh views; only live changes update an existing deployment.

use std::{sync::Arc, time::Duration};

use serde_json::{json, Map, Value};

use crate::{auth, config::ExtraModel, grabber, plugins, state::{Acct, AppState}};
use super::{
    instances::announce_event,
    transport::Tunnel,
    views::{machine_vram, push_agent, push_all_instances, push_instance, push_plugin_instances, running_anywhere},
    AGENT_PY, AGENT_VERSION, CG_PY,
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
    /// Start (or update) the agent.
    Start,
}

/// Deploy a plugin on a held machine (a redeploy when it runs there already).
pub fn deploy(acct: &Acct, session: &str, plugin: &str, variant: Option<&str>) -> Result<String, String> {
    let held = acct.status().machine(session).cloned().ok_or_else(|| format!("这个账号没有持有机器 {session}"))?;
    let installed = plugins::get(&acct.app, plugin).ok_or("这个插件没有安装")?;
    let (vram, _) = machine_vram(acct, session, &held.label);
    let nonce = auth::random_token(16).to_lowercase();
    let cfg = acct.app.plugin_config(plugin);
    let plan = plugins::plan(&cfg, &installed, variant, &held.label, vram, &nonce)?;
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
        m.replace(plugin, plan, nonce, line.clone());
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
        let outcome = match grabber::exec_on_machine(&acct, &session, code, Duration::from_secs(120), None).await {
            Ok(out) if out.ok() && out.stdout.contains("AGENT_STARTED") => Ok(()),
            Ok(out) => Err(out.summary()),
            Err(e) => Err(format!("{e:#}")),
        };
        let touched: Vec<String> = {
            let mut map = acct.rt.agents.lock().unwrap();
            let Some(m) = map.get_mut(&session) else { return };
            m.startup_result(&outcome)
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
        tunnel.control(&msg);
    }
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
        if !m.tunnel.as_ref().is_some_and(|t| Arc::ptr_eq(t, tunnel)) {
            return;
        }
        if m.old_hash.as_deref() == Some(tunnel.token_hash()) {
            // the agent that was to be replaced is still the one that runs: its token stays
            m.token_hash = m.old_hash.take();
            m.token = None;
        } else {
            m.old_hash = None;
        }
        m.version = Some(version.clone());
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
    use crate::{agent::{persist_entries, restore_entry}, config::AppConfig};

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
