use std::{
    collections::{HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, watch};

use crate::config::Config;

const MAX_LOGS: usize = 1000;
const RUNTIME_FILE: &str = "runtime.json";

#[derive(Serialize, Deserialize, Default)]
struct RuntimeFile {
    held: Option<HeldSession>,
    resume: bool,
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

#[derive(Clone, Serialize)]
pub struct LogEntry {
    pub id: u64,
    pub ts: i64,
    pub level: &'static str,
    pub msg: String,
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
}

#[derive(Clone, Serialize, Default)]
pub struct Status {
    pub phase: Phase,
    pub keepalive_active: bool,
    pub round: u64,
    pub attempts: u64,
    pub started_at: Option<i64>,
    pub next_attempt_at: Option<i64>,
    pub current_try: Option<String>,
    pub last_error: Option<String>,
    pub held: Option<HeldSession>,
}

pub struct TaskHandle {
    pub cancel: watch::Sender<bool>,
    pub join: tokio::task::JoinHandle<()>,
}

pub struct Inner {
    pub data_dir: PathBuf,
    pub admin_user: String,
    pub admin_pass: String,
    pub http: reqwest::Client,
    pub events: broadcast::Sender<(String, String)>,
    pub task: tokio::sync::Mutex<Option<TaskHandle>>,
    pub oauth: tokio::sync::Mutex<Option<crate::oauth::OAuthFlow>>,
    /// token hash -> expiry (unix seconds); persisted by `auth`.
    pub login_sessions: Mutex<HashMap<String, i64>>,
    /// Last runtime snapshot written to disk, to skip redundant writes.
    persisted_runtime: Mutex<String>,
    config: Mutex<Config>,
    status: Mutex<Status>,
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
    pub fn new(data_dir: PathBuf, config: Config, admin_user: String, admin_pass: String) -> Self {
        let (events, _) = broadcast::channel(512);
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .expect("failed to build http client");
        AppState(Arc::new(Inner {
            data_dir,
            admin_user,
            admin_pass,
            http,
            events,
            task: tokio::sync::Mutex::new(None),
            oauth: tokio::sync::Mutex::new(None),
            login_sessions: Mutex::new(HashMap::new()),
            persisted_runtime: Mutex::new(String::new()),
            config: Mutex::new(config),
            status: Mutex::new(Status::default()),
            logs: Mutex::new(VecDeque::new()),
        }))
    }

    pub fn config(&self) -> Config {
        self.config.lock().unwrap().clone()
    }

    /// Replace the in-memory config and persist it.
    pub fn set_config(&self, cfg: Config) -> std::io::Result<()> {
        crate::config::save(&self.data_dir, &cfg)?;
        *self.config.lock().unwrap() = cfg;
        Ok(())
    }

    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }

    pub fn update_status(&self, f: impl FnOnce(&mut Status)) {
        let snapshot = {
            let mut s = self.status.lock().unwrap();
            f(&mut s);
            s.clone()
        };
        self.persist_runtime(&snapshot);
        if let Ok(json) = serde_json::to_string(&snapshot) {
            let _ = self.events.send(("status".into(), json));
        }
    }

    /// Keep the held machine and "task should be running" on disk so a container
    /// restart neither forgets a billed machine nor silently stops the task.
    fn persist_runtime(&self, s: &Status) {
        let rt = RuntimeFile {
            held: s.held.clone(),
            resume: s.phase == Phase::Grabbing || s.keepalive_active,
        };
        let Ok(json) = serde_json::to_string(&rt) else { return };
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

    /// Restore the runtime snapshot at startup. Returns whether the task should resume.
    pub fn restore_runtime(&self) -> bool {
        let path = self.data_dir.join(RUNTIME_FILE);
        let Some(rt) = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str::<RuntimeFile>(&t).ok())
        else {
            return false;
        };
        if let Some(h) = rt.held.clone() {
            self.log("info", format!("已恢复持有的机器：{}（{}）", h.label, h.name));
            self.update_status(|s| {
                s.held = Some(h);
                s.phase = Phase::Holding;
            });
        }
        rt.resume
    }

    pub fn log(&self, level: &'static str, msg: impl Into<String>) {
        let msg = msg.into();
        println!("[{level}] {msg}");
        let entry = {
            let mut logs = self.logs.lock().unwrap();
            let id = logs.back().map(|e| e.id + 1).unwrap_or(1);
            let entry = LogEntry { id, ts: now_ms(), level, msg };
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
