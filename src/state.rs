use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{broadcast, watch};

use crate::config::{
    validate_account_name, valid_account_id, Account, AppConfig, Config, WebhookConfig, DEFAULT_ACCOUNT_ID,
};

const MAX_LOGS: usize = 1000;
const RUNTIME_FILE: &str = "runtime.json";

/// Per-account runtime snapshot kept on disk across restarts.
#[derive(Serialize, Deserialize, Default, Clone)]
struct RuntimeEntry {
    /// The machines the account holds; each one says whether it was being kept alive.
    #[serde(default)]
    machines: Vec<HeldSession>,
    /// How many machines a running grab still had to get.
    #[serde(default)]
    grabbing: u32,
    /// The layout from before an account could hold several machines: its one machine, and
    /// whether its task (grabbing, or keeping that machine alive) was running. Still written,
    /// so that an older panel finds its machine after a downgrade.
    #[serde(default)]
    held: Option<HeldSession>,
    #[serde(default)]
    resume: bool,
    /// Single-probe layout from before multi-machine monitoring (read only).
    #[serde(default, skip_serializing)]
    probe: Option<ProbePersist>,
    /// Running monitoring probes, so their reports keep being accepted after a restart.
    #[serde(default)]
    probes: Vec<ProbePersist>,
    /// The machine agents on the held machines and the plugins deployed there, so the agents
    /// can reconnect after a restart.
    #[serde(default)]
    agents: Vec<crate::agent::AgentPersist>,
}

#[derive(Serialize, Deserialize, Clone)]
struct ProbePersist {
    session: String,
    token_hash: String,
    #[serde(default)]
    external: bool,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// chmod 600 on unix; no-op elsewhere.
pub fn restrict_permissions(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

/// HOME of an account's `colab` processes: the CLI keeps its token and session
/// state below it. The default account keeps the original location.
pub fn account_home(data_dir: &Path, id: &str) -> PathBuf {
    if id == DEFAULT_ACCOUNT_ID {
        data_dir.to_path_buf()
    } else {
        data_dir.join("accounts").join(id)
    }
}

#[derive(Clone, Serialize)]
pub struct LogEntry {
    pub id: u64,
    pub ts: i64,
    pub level: &'static str,
    pub msg: String,
    /// Account the entry belongs to; `None` for panel-wide messages.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
}

#[derive(Clone, Copy, Serialize, Default, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    #[default]
    Idle,
    Grabbing,
    Holding,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct HeldSession {
    pub name: String,
    pub label: String,
    pub url: Option<String>,
    pub since: i64,
    pub last_keepalive: Option<i64>,
    pub keepalive_failures: u32,
    /// This machine is being kept alive.
    #[serde(default)]
    pub keepalive_active: bool,
    /// When its next keep-alive is due.
    #[serde(default)]
    pub next_keepalive_at: Option<i64>,
}

/// An account's grab (the counters below describe the running or the last one) and the
/// machines it holds. A grab gets one more machine while the others are kept alive.
#[derive(Clone, Serialize, Default)]
pub struct Status {
    /// Grabbing while a grab runs, else Holding with a machine, else Idle: set from the
    /// fields below on every change.
    pub phase: Phase,
    /// How many machines the running grab still has to get; 0 when no grab runs.
    pub grabbing: u32,
    pub round: u64,
    pub attempts: u64,
    pub started_at: Option<i64>,
    pub next_attempt_at: Option<i64>,
    pub current_try: Option<String>,
    pub last_error: Option<String>,
    /// In the order they were obtained.
    pub machines: Vec<HeldSession>,
}

impl Status {
    pub fn machine(&self, name: &str) -> Option<&HeldSession> {
        self.machines.iter().find(|m| m.name == name)
    }

    pub fn machine_mut(&mut self, name: &str) -> Option<&mut HeldSession> {
        self.machines.iter_mut().find(|m| m.name == name)
    }

    fn derive_phase(&mut self) {
        self.phase = if self.grabbing > 0 {
            Phase::Grabbing
        } else if self.machines.is_empty() {
            Phase::Idle
        } else {
            Phase::Holding
        };
    }
}

pub struct TaskHandle {
    pub cancel: watch::Sender<bool>,
    pub join: tokio::task::JoinHandle<()>,
}

/// Runtime state of one Colab account.
pub struct AccountRt {
    pub id: String,
    pub status: Mutex<Status>,
    /// Last `colab usage` result.
    pub usage: Mutex<Option<crate::colab::usage::UsageInfo>>,
    /// Current / last code run on each held machine, keyed by session name.
    pub exec: Mutex<HashMap<String, crate::exec::ExecRun>>,
    /// Monitored machines (held and external), keyed by session name.
    pub probe: Mutex<crate::probe::Probes>,
    /// The machine agent of each held machine that has one, and the plugins deployed there:
    /// session name -> its state. Never lock anything else while holding it.
    pub agents: Mutex<HashMap<String, crate::agent::MachineAgent>>,
    /// The grab in progress.
    pub task: tokio::sync::Mutex<Option<TaskHandle>>,
    /// The keep-alive loops, keyed by session name.
    pub keepalives: Mutex<HashMap<String, TaskHandle>>,
    pub oauth: tokio::sync::Mutex<Option<crate::colab::oauth::OAuthFlow>>,
}

impl AccountRt {
    fn new(id: &str) -> Arc<Self> {
        Arc::new(AccountRt {
            id: id.to_string(),
            status: Mutex::new(Status::default()),
            usage: Mutex::new(None),
            exec: Mutex::new(HashMap::new()),
            probe: Mutex::new(crate::probe::Probes::new()),
            agents: Mutex::new(HashMap::new()),
            task: tokio::sync::Mutex::new(None),
            keepalives: Mutex::new(HashMap::new()),
            oauth: tokio::sync::Mutex::new(None),
        })
    }
}

pub struct Inner {
    pub data_dir: PathBuf,
    pub admin_user: String,
    pub admin_pass: String,
    pub http: reqwest::Client,
    pub events: broadcast::Sender<(String, String)>,
    /// Wakes the usage poller early (interval changed).
    pub usage_wakeup: tokio::sync::Notify,
    /// token hash -> expiry (unix seconds); persisted by `auth`.
    pub login_sessions: Mutex<HashMap<String, i64>>,
    /// The installed plugins, read from `data/plugins/`: id -> what was read. Never lock
    /// anything else while holding it.
    pub plugins: Mutex<BTreeMap<String, Arc<crate::plugins::Installed>>>,
    /// The chat engine's state (docs/architecture.md).
    pub chat: crate::chat::ChatState,
    /// The OpenAI-compatible API's state.
    pub openai: crate::openai::ApiState,
    /// Last runtime snapshot written to disk, to skip redundant writes.
    persisted_runtime: Mutex<String>,
    config: Mutex<AppConfig>,
    accounts: Mutex<HashMap<String, Arc<AccountRt>>>,
    logs: Mutex<VecDeque<LogEntry>>,
}

#[derive(Clone)]
pub struct AppState(Arc<Inner>);

impl std::ops::Deref for AppState {
    type Target = Inner;
    fn deref(&self) -> &Inner {
        &self.0
    }
}

impl AppState {
    pub fn new(data_dir: PathBuf, config: AppConfig, admin_user: String, admin_pass: String) -> Self {
        let (events, _) = broadcast::channel(512);
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .expect("failed to build http client");
        let accounts = config
            .accounts
            .iter()
            .map(|a| (a.id.clone(), AccountRt::new(&a.id)))
            .collect();
        AppState(Arc::new(Inner {
            data_dir,
            admin_user,
            admin_pass,
            http,
            events,
            usage_wakeup: tokio::sync::Notify::new(),
            login_sessions: Mutex::new(HashMap::new()),
            plugins: Mutex::new(BTreeMap::new()),
            chat: Default::default(),
            openai: Default::default(),
            persisted_runtime: Mutex::new(String::new()),
            config: Mutex::new(config),
            accounts: Mutex::new(accounts),
            logs: Mutex::new(VecDeque::new()),
        }))
    }

    // ---------- config ----------

    pub fn webhook(&self) -> WebhookConfig {
        self.config.lock().unwrap().webhook.clone()
    }

    pub fn usage_interval_mins(&self) -> u64 {
        self.config.lock().unwrap().usage_interval_mins
    }

    /// The 设置 tab's panel-wide preferences.
    pub fn settings(&self) -> crate::config::Settings {
        self.config.lock().unwrap().settings.clone()
    }

    pub fn mcp_config(&self) -> crate::config::McpConfig {
        self.config.lock().unwrap().mcp.clone()
    }

    pub fn openai_config(&self) -> crate::config::OpenAiConfig {
        self.config.lock().unwrap().openai.clone()
    }

    pub fn probe_config(&self) -> crate::config::ProbeConfig {
        self.config.lock().unwrap().probe.clone()
    }

    /// The download tokens shared by the plugins that declare them.
    pub fn tokens(&self) -> crate::config::Tokens {
        self.config.lock().unwrap().tokens.clone()
    }

    /// What the panel keeps for a plugin (enabled, settings); the defaults when nothing yet.
    pub fn plugin_config(&self, id: &str) -> crate::config::PluginConfig {
        self.config.lock().unwrap().plugins.get(id).cloned().unwrap_or_default()
    }

    /// What the panel keeps for every plugin that has settings or was enabled / disabled.
    pub fn plugin_configs(&self) -> BTreeMap<String, crate::config::PluginConfig> {
        self.config.lock().unwrap().plugins.clone()
    }

    /// Built-in plugins the user deleted.
    pub fn plugins_dismissed(&self) -> Vec<String> {
        self.config.lock().unwrap().plugins_dismissed.clone()
    }

    /// The task settings, shared by all accounts.
    pub fn task(&self) -> Config {
        self.config.lock().unwrap().task.clone()
    }

    /// Change the task settings and persist them.
    pub fn update_task(&self, f: impl FnOnce(&mut Config) -> Result<(), String>) -> Result<(), String> {
        self.update_config(|c| f(&mut c.task))
    }

    /// Apply a change to the config and persist it. Nothing changes if `f`
    /// returns an error or the file cannot be written.
    pub fn update_config<T>(&self, f: impl FnOnce(&mut AppConfig) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.config.lock().unwrap();
        let mut next = guard.clone();
        let out = f(&mut next)?;
        crate::config::save(&self.data_dir, &next).map_err(|e| format!("保存配置失败：{e}"))?;
        *guard = next;
        Ok(out)
    }

    // ---------- accounts ----------

    pub fn acct(&self, id: &str) -> Option<Acct> {
        let rt = self.accounts.lock().unwrap().get(id).cloned()?;
        Some(Acct { app: self.clone(), rt })
    }

    /// The default account if it exists, else the first one.
    pub fn default_acct(&self) -> Acct {
        let id = {
            let cfg = self.config.lock().unwrap();
            cfg.account(DEFAULT_ACCOUNT_ID)
                .or_else(|| cfg.accounts.first())
                .map(|a| a.id.clone())
                .unwrap_or_else(|| DEFAULT_ACCOUNT_ID.to_string())
        };
        self.acct(&id).unwrap_or_else(|| {
            let rt = AccountRt::new(&id);
            self.accounts.lock().unwrap().insert(id.clone(), rt.clone());
            Acct { app: self.clone(), rt }
        })
    }

    /// All accounts, in the order they were added.
    pub fn all_accts(&self) -> Vec<Acct> {
        let ids: Vec<String> = self.config.lock().unwrap().accounts.iter().map(|a| a.id.clone()).collect();
        ids.iter().filter_map(|id| self.acct(id)).collect()
    }

    pub fn accounts_json(&self) -> Value {
        let cfg = self.config.lock().unwrap();
        let list: Vec<Value> = cfg
            .accounts
            .iter()
            .map(|a| {
                json!({
                    "id": a.id,
                    "name": a.name,
                    "auth_mode": a.auth_mode,
                    "is_default": a.id == DEFAULT_ACCOUNT_ID,
                })
            })
            .collect();
        json!(list)
    }

    /// Tell open tabs the account list changed.
    pub fn broadcast_accounts(&self) {
        let _ = self.events.send(("accounts".into(), self.accounts_json().to_string()));
    }

    pub fn create_account(&self, name: &str) -> Result<Acct, String> {
        let name = validate_account_name(name)?;
        let id = loop {
            let id = format!("a{}", crate::auth::random_token(8).to_lowercase());
            if !self.accounts.lock().unwrap().contains_key(&id) {
                break id;
            }
        };
        self.update_config(|c| {
            if c.accounts.iter().any(|a| a.name == name) {
                return Err("已有同名账号".into());
            }
            c.accounts.push(Account::new(&id, &name));
            Ok(())
        })?;
        let _ = std::fs::create_dir_all(account_home(&self.data_dir, &id));
        let rt = AccountRt::new(&id);
        self.accounts.lock().unwrap().insert(id.clone(), rt.clone());
        self.log("info", format!("已添加账号「{name}」"));
        self.broadcast_accounts();
        Ok(Acct { app: self.clone(), rt })
    }

    pub fn rename_account(&self, id: &str, name: &str) -> Result<(), String> {
        let name = validate_account_name(name)?;
        self.update_config(|c| {
            if c.accounts.iter().any(|a| a.name == name && a.id != id) {
                return Err("已有同名账号".into());
            }
            let a = c.account_mut(id).ok_or("账号不存在")?;
            a.name = name.clone();
            Ok(())
        })?;
        self.broadcast_accounts();
        Ok(())
    }

    /// Remove an account (never the default one) and its credentials directory.
    pub async fn delete_account(&self, id: &str) -> Result<(), String> {
        if id == DEFAULT_ACCOUNT_ID {
            return Err("默认账号不能删除".into());
        }
        let acct = self.acct(id).ok_or("账号不存在")?;
        if crate::grabber::is_grabbing(&acct).await {
            return Err("请先停止这个账号的抢机".into());
        }
        if !acct.status().machines.is_empty() {
            return Err("这个账号还持有机器，请先释放".into());
        }
        let name = acct.name();
        crate::colab::oauth::cancel(&acct).await;
        self.update_config(|c| {
            c.accounts.retain(|a| a.id != id);
            Ok(())
        })?;
        self.accounts.lock().unwrap().remove(id);
        if valid_account_id(id) {
            let _ = std::fs::remove_dir_all(account_home(&self.data_dir, id));
            let _ = crate::probe::metrics::delete(&self.data_dir, id);
        }
        self.persist_runtime();
        self.log("info", format!("已删除账号「{name}」"));
        self.broadcast_accounts();
        Ok(())
    }

    // ---------- runtime persistence ----------

    /// Keep held machines and "task should be running" on disk so a container
    /// restart neither forgets a billed machine nor silently stops a task.
    pub(crate) fn persist_runtime(&self) {
        let map: BTreeMap<String, RuntimeEntry> = {
            let accounts = self.accounts.lock().unwrap();
            accounts
                .iter()
                .map(|(id, rt)| {
                    // taken before the status: the agents lock is never held with another one
                    let agents = crate::agent::persist_entries(rt);
                    let s = rt.status.lock().unwrap();
                    let probes = rt
                        .probe
                        .lock()
                        .unwrap()
                        .iter()
                        .filter(|entry| !entry.1.installing)
                        .filter_map(|(session, p)| {
                            p.token_hash.as_ref().map(|token_hash| ProbePersist {
                                session: session.clone(),
                                token_hash: token_hash.clone(),
                                external: p.external,
                            })
                        })
                        .collect();
                    let entry = RuntimeEntry {
                        machines: s.machines.clone(),
                        grabbing: s.grabbing,
                        held: s.machines.first().cloned(),
                        resume: s.grabbing > 0 || s.machines.iter().any(|m| m.keepalive_active),
                        probe: None,
                        probes,
                        agents,
                    };
                    (id.clone(), entry)
                })
                .collect()
        };
        let Ok(json) = serde_json::to_string(&map) else { return };
        let mut last = self.persisted_runtime.lock().unwrap();
        if *last == json {
            return;
        }
        let path = self.data_dir.join(RUNTIME_FILE);
        let tmp = self.data_dir.join(format!("{RUNTIME_FILE}.tmp"));
        if std::fs::write(&tmp, &json).is_ok() && std::fs::rename(&tmp, &path).is_ok() {
            *last = json;
        }
    }

    /// Restore held machines after a restart; returns the accounts that had a grab running or
    /// a machine kept alive (`grabber::resume` takes it from the restored status).
    pub fn restore_runtime(&self) -> Vec<Acct> {
        let path = self.data_dir.join(RUNTIME_FILE);
        let Some(value) = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        else {
            return Vec::new();
        };
        // before multi-account support the file held one entry for the only account
        let legacy = value.get("held").is_some() || value.get("resume").is_some();
        let entries: BTreeMap<String, RuntimeEntry> = if legacy {
            serde_json::from_value::<RuntimeEntry>(value)
                .map(|e| BTreeMap::from([(DEFAULT_ACCOUNT_ID.to_string(), e)]))
                .unwrap_or_default()
        } else {
            serde_json::from_value(value).unwrap_or_default()
        };
        let mut resume = Vec::new();
        for (id, entry) in entries {
            let Some(acct) = self.acct(&id) else { continue };
            // a file written before an account could hold several machines has the one in `held`
            let was_running = entry.resume;
            let mut machines = entry.machines;
            if machines.is_empty() {
                if let Some(mut h) = entry.held {
                    h.keepalive_active = was_running;
                    machines.push(h);
                }
            }
            let grabbing = match entry.grabbing {
                0 if machines.is_empty() && was_running => 1,
                n => n,
            };
            for m in &mut machines {
                m.next_keepalive_at = None;
            }
            let holds = |session: &str| machines.iter().any(|m| m.name == session);
            for pr in entry.probe.into_iter().chain(entry.probes) {
                if pr.external || holds(&pr.session) {
                    acct.rt.probe.lock().unwrap().insert(
                        pr.session,
                        crate::probe::ProbeState {
                            token_hash: Some(pr.token_hash),
                            external: pr.external,
                            ..Default::default()
                        },
                    );
                }
            }
            for ap in entry.agents {
                if holds(&ap.session) {
                    crate::agent::restore_entry(&acct, ap);
                }
            }
            for m in &machines {
                acct.log("info", format!("已恢复持有的机器：{}（{}）", m.label, m.name));
            }
            let pending = grabbing > 0 || machines.iter().any(|m| m.keepalive_active);
            if !machines.is_empty() || grabbing > 0 {
                acct.update_status(|s| {
                    s.machines = machines;
                    s.grabbing = grabbing;
                });
            }
            if pending {
                resume.push(acct);
            }
        }
        resume
    }

    // ---------- logs ----------

    /// Panel-wide log entry (not tied to an account).
    pub fn log(&self, level: &'static str, msg: impl Into<String>) {
        self.push_log(None, level, msg.into());
    }

    fn push_log(&self, account: Option<String>, level: &'static str, msg: String) {
        match &account {
            Some(a) => println!("[{level}] [{a}] {msg}"),
            None => println!("[{level}] {msg}"),
        }
        let entry = {
            let mut logs = self.logs.lock().unwrap();
            let id = logs.back().map(|e| e.id + 1).unwrap_or(1);
            let entry = LogEntry { id, ts: now_ms(), level, msg, account };
            logs.push_back(entry.clone());
            while logs.len() > MAX_LOGS {
                logs.pop_front();
            }
            entry
        };
        if let Ok(json) = serde_json::to_string(&entry) {
            let _ = self.events.send(("log".into(), json));
        }
    }

    pub fn logs(&self) -> Vec<LogEntry> {
        self.logs.lock().unwrap().iter().cloned().collect()
    }
}

/// Handle to one account: everything the grabber, the CLI wrapper and the
/// HTTP handlers need to act on its behalf.
#[derive(Clone)]
pub struct Acct {
    pub app: AppState,
    pub rt: Arc<AccountRt>,
}

impl Acct {
    pub fn id(&self) -> &str {
        &self.rt.id
    }

    pub fn name(&self) -> String {
        self.app
            .config
            .lock()
            .unwrap()
            .account(&self.rt.id)
            .map(|a| a.name.clone())
            .unwrap_or_else(|| self.rt.id.clone())
    }

    /// The task settings this account grabs with: the shared ones.
    pub fn config(&self) -> Config {
        self.app.task()
    }

    /// How the colab CLI signs in for this account.
    pub fn auth_mode(&self) -> crate::config::AuthMode {
        self.app.config.lock().unwrap().account(&self.rt.id).map(|a| a.auth_mode).unwrap_or_default()
    }

    pub fn set_auth_mode(&self, mode: crate::config::AuthMode) -> Result<(), String> {
        let id = self.rt.id.clone();
        self.app.update_config(|c| {
            c.account_mut(&id).ok_or("账号不存在")?.auth_mode = mode;
            Ok(())
        })
    }

    pub fn status(&self) -> Status {
        self.rt.status.lock().unwrap().clone()
    }

    /// The machine a request means: the named one, or the only one this account holds when
    /// no name is given.
    pub fn pick_machine(&self, name: Option<&str>) -> Result<HeldSession, String> {
        let mut machines = self.status().machines;
        match name.map(str::trim).filter(|n| !n.is_empty()) {
            Some(n) => machines
                .into_iter()
                .find(|m| m.name == n)
                .ok_or_else(|| format!("这个账号没有持有机器 {n}")),
            None => match machines.len() {
                0 => Err("这个账号当前没有持有的机器".into()),
                1 => Ok(machines.remove(0)),
                _ => Err("这个账号持有多台机器，请指明是哪一台".into()),
            },
        }
    }

    pub fn usage(&self) -> Option<crate::colab::usage::UsageInfo> {
        self.rt.usage.lock().unwrap().clone()
    }

    pub fn update_status(&self, f: impl FnOnce(&mut Status)) {
        let snapshot = {
            let mut s = self.rt.status.lock().unwrap();
            f(&mut s);
            s.derive_phase();
            s.clone()
        };
        self.app.persist_runtime();
        let payload = json!({ "account": self.rt.id, "status": snapshot });
        let _ = self.app.events.send(("status".into(), payload.to_string()));
    }

    pub fn log(&self, level: &'static str, msg: impl Into<String>) {
        self.app.push_log(Some(self.rt.id.clone()), level, msg.into());
    }

    pub fn home(&self) -> PathBuf {
        account_home(&self.app.data_dir, &self.rt.id)
    }

    pub fn adc_path(&self) -> PathBuf {
        self.home().join("adc.json")
    }
}
