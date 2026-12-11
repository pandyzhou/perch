use std::{collections::HashSet, path::Path};

use serde::{Deserialize, Serialize};

pub const GPU_MODELS: &[&str] = &["T4", "L4", "G4", "H100", "A100"];
pub const TPU_MODELS: &[&str] = &["v5e1", "v6e1"];
/// GPUs that offer a high-RAM machine shape (`--high-mem`).
pub const HIGH_MEM_GPUS: &[&str] = &["T4", "A100"];

/// The account that existed before multi-account support. It keeps using the
/// original paths under the data dir, so upgrading needs no new login.
pub const DEFAULT_ACCOUNT_ID: &str = "default";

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
  "account": "{{account}}",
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

impl WebhookConfig {
    pub fn validate(&mut self) -> Result<(), String> {
        self.method = self.method.to_uppercase();
        if self.method != "POST" && self.method != "GET" {
            return Err("Webhook 方法只支持 POST 或 GET".into());
        }
        if self.enabled && !(self.url.starts_with("http://") || self.url.starts_with("https://")) {
            return Err("Webhook URL 必须以 http:// 或 https:// 开头".into());
        }
        Ok(())
    }
}

/// MCP access for AI clients. Only a SHA-256 hash of the token is stored.
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct McpConfig {
    pub enabled: bool,
    pub token_hash: String,
    pub allow_query: bool,
    pub allow_control: bool,
    pub allow_exec: bool,
    pub allow_config: bool,
}

impl Default for McpConfig {
    fn default() -> Self {
        McpConfig {
            enabled: false,
            token_hash: String::new(),
            allow_query: true,
            allow_control: true,
            allow_exec: true,
            allow_config: true,
        }
    }
}

/// Monitoring agent installed on held machines; it reports to `public_url`.
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct ProbeConfig {
    pub auto_install: bool,
    pub interval_secs: u64,
    /// Base URL of the panel as reachable from the internet, e.g. https://panel.example.com
    pub public_url: String,
}

impl Default for ProbeConfig {
    fn default() -> Self {
        ProbeConfig { auto_install: true, interval_secs: 15, public_url: String::new() }
    }
}

impl ProbeConfig {
    pub fn validate(&mut self) -> Result<(), String> {
        if !(5..=300).contains(&self.interval_secs) {
            return Err("上报间隔需在 5～300 秒之间".into());
        }
        let url = self.public_url.trim().trim_end_matches('/').to_string();
        if !url.is_empty() && !(url.starts_with("https://") || url.starts_with("http://")) {
            return Err("面板地址必须以 http:// 或 https:// 开头".into());
        }
        if url.chars().any(|c| c.is_whitespace() || c == '\'' || c == '"') {
            return Err("面板地址格式不对".into());
        }
        self.public_url = url;
        Ok(())
    }
}

/// Task settings of one Colab account.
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
        Ok(())
    }
}

/// A model downloaded onto every deployed machine (a LoRA from Civitai, a file on HuggingFace...).
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Default)]
#[serde(default)]
pub struct ExtraModel {
    pub id: String,
    /// Download link: Civitai API download link, HuggingFace resolve link or any https link.
    pub url: String,
    /// Folder under ComfyUI/models.
    pub folder: String,
    pub filename: String,
    pub name: String,
    /// Approximate size in bytes; 0 = unknown.
    pub size: u64,
    /// Civitai's base model, if known.
    pub base_model: String,
    /// Page to open in the browser.
    pub page: String,
    /// Trigger words from Civitai (its trained words and version notes); None = not looked up yet.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trained_words: Option<Vec<String>>,
}

/// ComfyUI on the held machine (per account).
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(default)]
pub struct ComfySettings {
    /// Deploy ComfyUI right after a machine was obtained.
    pub auto_deploy: bool,
    /// MOSS-Image weights: "standard" (int8 DiT, small VAE, ~16.4 GB) or "quality" (BF16 DiT, full
    /// VAE, ~20.9 GB); both with the Heretic int8 text encoder.
    pub profile: String,
    pub extra_models: Vec<ExtraModel>,
}

impl Default for ComfySettings {
    fn default() -> Self {
        ComfySettings { auto_deploy: false, profile: "standard".into(), extra_models: Vec::new() }
    }
}

impl ComfySettings {
    pub fn validate(&self) -> Result<(), String> {
        if !matches!(self.profile.as_str(), "standard" | "quality") {
            return Err("未知的模型组合".into());
        }
        Ok(())
    }
}

/// Tokens for downloading models (shared by all accounts); never sent back to the page.
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(default)]
pub struct ComfyTokens {
    pub civitai: String,
    pub huggingface: String,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Account {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub config: Config,
    #[serde(default)]
    pub comfy: ComfySettings,
}

impl Account {
    pub fn default_account(config: Config) -> Self {
        Account { id: DEFAULT_ACCOUNT_ID.into(), name: "默认账号".into(), config, comfy: ComfySettings::default() }
    }
}

/// Everything in config.json: the accounts and the shared notification settings.
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct AppConfig {
    pub accounts: Vec<Account>,
    pub webhook: WebhookConfig,
    /// How often to query every account's compute-unit balance; 0 = off.
    pub usage_interval_mins: u64,
    pub mcp: McpConfig,
    pub probe: ProbeConfig,
    pub comfy_tokens: ComfyTokens,
}

impl Default for AppConfig {
    fn default() -> Self {
        AppConfig {
            accounts: vec![Account::default_account(Config::default())],
            webhook: WebhookConfig::default(),
            usage_interval_mins: 5,
            mcp: McpConfig::default(),
            probe: ProbeConfig::default(),
            comfy_tokens: ComfyTokens::default(),
        }
    }
}

impl AppConfig {
    pub fn account(&self, id: &str) -> Option<&Account> {
        self.accounts.iter().find(|a| a.id == id)
    }

    pub fn account_mut(&mut self, id: &str) -> Option<&mut Account> {
        self.accounts.iter_mut().find(|a| a.id == id)
    }
}

/// Account ids are used as directory names: lowercase letters and digits only.
pub fn valid_account_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 24 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
}

pub fn validate_account_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 32 {
        return Err("账号名称需为 1～32 个字符".into());
    }
    if name.chars().any(char::is_control) {
        return Err("账号名称不能包含控制字符".into());
    }
    Ok(name.to_string())
}

fn config_path(dir: &Path) -> std::path::PathBuf {
    dir.join("config.json")
}

pub fn load(dir: &Path) -> AppConfig {
    let path = config_path(dir);
    let Ok(text) = std::fs::read_to_string(&path) else { return AppConfig::default() };
    let value: serde_json::Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("配置文件 {} 解析失败（{e}），使用默认配置", path.display());
            return AppConfig::default();
        }
    };
    let mut cfg = if value.get("accounts").is_some() {
        match serde_json::from_value::<AppConfig>(value) {
            Ok(c) => c,
            Err(e) => {
                eprintln!("配置文件 {} 解析失败（{e}），使用默认配置", path.display());
                AppConfig::default()
            }
        }
    } else {
        // single-account layout from before multi-account support
        let legacy: Config = serde_json::from_value(value.clone()).unwrap_or_default();
        let webhook: WebhookConfig = value
            .get("webhook")
            .cloned()
            .and_then(|w| serde_json::from_value(w).ok())
            .unwrap_or_default();
        AppConfig { accounts: vec![Account::default_account(legacy)], webhook, ..AppConfig::default() }
    };
    let mut seen = HashSet::new();
    cfg.accounts.retain(|a| valid_account_id(&a.id) && seen.insert(a.id.clone()));
    if cfg.accounts.is_empty() {
        cfg.accounts.push(Account::default_account(Config::default()));
    }
    cfg
}

pub fn save(dir: &Path, cfg: &AppConfig) -> std::io::Result<()> {
    let path = config_path(dir);
    let tmp = dir.join("config.json.tmp");
    let json = serde_json::to_string_pretty(cfg).map_err(std::io::Error::other)?;
    std::fs::write(&tmp, json)?;
    crate::state::restrict_permissions(&tmp);
    std::fs::rename(&tmp, &path)
}
