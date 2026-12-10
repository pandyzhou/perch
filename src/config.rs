use std::path::Path;

use serde::{Deserialize, Serialize};

pub const GPU_MODELS: &[&str] = &["T4", "L4", "G4", "H100", "A100"];
pub const TPU_MODELS: &[&str] = &["v5e1", "v6e1"];
/// GPUs that offer a high-RAM machine shape (`--high-mem`).
pub const HIGH_MEM_GPUS: &[&str] = &["T4", "A100"];

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum AuthMode {
    #[default]
    Oauth2,
    Adc,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Candidate {
    /// "cpu" | "gpu" | "tpu"
    pub kind: String,
    pub model: String,
    pub high_mem: bool,
    pub enabled: bool,
}

impl Default for Candidate {
    fn default() -> Self {
        Candidate { kind: "gpu".into(), model: "A100".into(), high_mem: false, enabled: true }
    }
}

impl Candidate {
    pub fn label(&self) -> String {
        let base = match self.kind.as_str() {
            "gpu" => format!("GPU {}", self.model),
            "tpu" => format!("TPU {}", self.model),
            _ => "CPU".to_string(),
        };
        if self.high_mem {
            format!("{base}（高内存）")
        } else {
            base
        }
    }

    /// Flags passed to `colab new`.
    pub fn args(&self) -> Vec<String> {
        let mut v = Vec::new();
        match self.kind.as_str() {
            "gpu" => {
                v.push("--gpu".into());
                v.push(self.model.clone());
            }
            "tpu" => {
                v.push("--tpu".into());
                v.push(self.model.clone());
            }
            _ => {}
        }
        if self.high_mem {
            v.push("--high-mem".into());
        }
        v
    }

    fn validate(&self) -> Result<(), String> {
        match self.kind.as_str() {
            "gpu" if GPU_MODELS.contains(&self.model.as_str()) => Ok(()),
            "tpu" if TPU_MODELS.contains(&self.model.as_str()) => Ok(()),
            "cpu" => Ok(()),
            _ => Err(format!("不支持的机型：{} {}", self.kind, self.model)),
        }
    }
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct WebhookConfig {
    pub enabled: bool,
    pub url: String,
    /// "POST" | "GET"
    pub method: String,
    /// One "Header-Name: value" per line.
    pub headers: String,
    pub body_template: String,
    pub on_success: bool,
    pub on_lost: bool,
    pub on_auth_error: bool,
}

pub const DEFAULT_BODY_TEMPLATE: &str = r#"{
  "event": "{{event}}",
  "message": "{{message}}",
  "accelerator": "{{accelerator}}",
  "session": "{{session}}",
  "url": "{{url}}",
  "time": "{{time}}"
}"#;

impl Default for WebhookConfig {
    fn default() -> Self {
        WebhookConfig {
            enabled: false,
            url: String::new(),
            method: "POST".into(),
            headers: String::new(),
            body_template: DEFAULT_BODY_TEMPLATE.into(),
            on_success: true,
            on_lost: true,
            on_auth_error: true,
        }
    }
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Config {
    /// Tried in order within each round.
    pub candidates: Vec<Candidate>,
    /// Seconds to wait between rounds.
    pub interval_secs: u64,
    /// Random extra seconds (0..=jitter) added to each wait.
    pub jitter_secs: u64,
    /// 0 = unlimited.
    pub max_rounds: u64,
    /// Timeout of a single `colab new`.
    pub attempt_timeout_secs: u64,
    pub session_prefix: String,
    /// Value for COLAB_CLI_ASSIGN_RETRIES (the CLI's own internal retries).
    pub cli_assign_retries: u32,
    pub auth_mode: AuthMode,
    pub keepalive_enabled: bool,
    pub keepalive_interval_secs: u64,
    pub regrab_on_lost: bool,
    pub webhook: WebhookConfig,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            candidates: vec![
                Candidate { kind: "gpu".into(), model: "A100".into(), high_mem: false, enabled: true },
                Candidate { kind: "gpu".into(), model: "L4".into(), high_mem: false, enabled: true },
            ],
            interval_secs: 120,
            jitter_secs: 30,
            max_rounds: 0,
            attempt_timeout_secs: 300,
            session_prefix: "grab".into(),
            cli_assign_retries: 0,
            auth_mode: AuthMode::Oauth2,
            keepalive_enabled: true,
            keepalive_interval_secs: 300,
            regrab_on_lost: false,
            webhook: WebhookConfig::default(),
        }
    }
}

impl Config {
    pub fn validate(&mut self) -> Result<(), String> {
        if self.interval_secs < 30 {
            return Err("重试间隔不能小于 30 秒，太频繁可能触发 Colab 限制".into());
        }
        if !(30..=1800).contains(&self.attempt_timeout_secs) {
            return Err("单次申请超时需在 30～1800 秒之间".into());
        }
        if self.jitter_secs > 3600 {
            return Err("随机抖动不能超过 3600 秒".into());
        }
        if self.keepalive_interval_secs < 60 {
            return Err("保活间隔不能小于 60 秒".into());
        }
        if self.cli_assign_retries > 10 {
            return Err("CLI 内部重试次数不能超过 10".into());
        }
        let prefix_ok = !self.session_prefix.is_empty()
            && self.session_prefix.len() <= 32
            && self
                .session_prefix
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
        if !prefix_ok {
            return Err("会话名前缀只能包含字母、数字、- 和 _，长度 1～32".into());
        }
        for c in &mut self.candidates {
            c.kind = c.kind.to_lowercase();
            if c.kind == "cpu" {
                c.model.clear();
            }
            // only CPU, T4 and A100 have a high-RAM shape
            if c.high_mem && !(c.kind == "cpu" || HIGH_MEM_GPUS.contains(&c.model.as_str())) {
                c.high_mem = false;
            }
            c.validate()?;
        }
        let wh = &mut self.webhook;
        wh.method = wh.method.to_uppercase();
        if wh.method != "POST" && wh.method != "GET" {
            return Err("Webhook 方法只支持 POST 或 GET".into());
        }
        if wh.enabled && !(wh.url.starts_with("http://") || wh.url.starts_with("https://")) {
            return Err("Webhook URL 必须以 http:// 或 https:// 开头".into());
        }
        Ok(())
    }
}

fn config_path(dir: &Path) -> std::path::PathBuf {
    dir.join("config.json")
}

pub fn load(dir: &Path) -> Config {
    let path = config_path(dir);
    match std::fs::read_to_string(&path) {
        Ok(s) => match serde_json::from_str::<Config>(&s) {
            Ok(c) => c,
            Err(e) => {
                eprintln!("配置文件 {} 解析失败（{e}），使用默认配置", path.display());
                Config::default()
            }
        },
        Err(_) => Config::default(),
    }
}

pub fn save(dir: &Path, cfg: &Config) -> std::io::Result<()> {
    let path = config_path(dir);
    let tmp = dir.join("config.json.tmp");
    let json = serde_json::to_string_pretty(cfg).map_err(std::io::Error::other)?;
    std::fs::write(&tmp, json)?;
    crate::state::restrict_permissions(&tmp);
    std::fs::rename(&tmp, &path)
}
