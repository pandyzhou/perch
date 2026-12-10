use std::{
    collections::{HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tokio::sync::{broadcast, watch};

use crate::config::Config;

const MAX_LOGS: usize = 1000;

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

#[derive(Clone, Serialize)]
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
    pub login_sessions: Mutex<HashMap<String, Instant>>,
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
        if let Ok(json) = serde_json::to_string(&snapshot) {
            let _ = self.events.send(("status".into(), json));
        }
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
