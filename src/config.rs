use std::{
    collections::{BTreeMap, HashSet},
    path::Path,
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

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

/// Task settings: one set, used by every account.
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

/// An entry of a plugin's `models` setting: a model downloaded onto every machine that runs the
/// plugin (a LoRA from Civitai, a file on HuggingFace...).
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Default)]
#[serde(default)]
pub struct ExtraModel {
    pub id: String,
    /// Download link: Civitai API download link, HuggingFace resolve link or any https link.
    pub url: String,
    /// The folder choice of the setting (a key of its `folders`).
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

/// Download tokens shared by every plugin that declares them; never sent back to the page.
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(default)]
pub struct Tokens {
    pub civitai: String,
    pub huggingface: String,
}

/// What the panel keeps for an installed plugin: one set of settings, shared by every machine.
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct PluginConfig {
    pub enabled: bool,
    /// Setting id -> value; a `models` setting holds a list of `ExtraModel`.
    pub settings: Map<String, Value>,
    /// Package signature of the built-in copy the panel last installed for this plugin. An
    /// installed copy whose signature still equals it was never edited (migrate.rs).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub builtin_sig: Option<String>,
}

impl Default for PluginConfig {
    fn default() -> Self {
        PluginConfig { enabled: true, settings: Map::new(), builtin_sig: None }
    }
}

/// The plugin that took over the ComfyUI settings from before plugins.
pub const LEGACY_PLUGIN: &str = "moss-image";

/// A Colab login: the machines and compute units of one Google account. The task and plugin
/// settings are shared by all accounts.
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Account {
    pub id: String,
    pub name: String,
    /// How the colab CLI signs in for this account.
    #[serde(default)]
    pub auth_mode: AuthMode,
    /// The task and ComfyUI settings each account had before they were shared: read by `load`
    /// to make the shared ones, never written again.
    #[serde(default, rename = "config", skip_serializing)]
    old_config: Option<Value>,
    #[serde(default, rename = "comfy", skip_serializing)]
    old_comfy: Option<Value>,
}

impl Account {
    pub fn new(id: &str, name: &str) -> Self {
        Account { id: id.into(), name: name.into(), auth_mode: AuthMode::default(), old_config: None, old_comfy: None }
    }

    fn default_account() -> Self {
        Account::new(DEFAULT_ACCOUNT_ID, "默认账号")
    }
}

/// Everything in config.json: the accounts and the shared notification settings.
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct AppConfig {
    pub accounts: Vec<Account>,
    /// The task settings every account grabs and keeps machines with.
    pub task: Config,
    pub webhook: WebhookConfig,
    /// How often to query every account's compute-unit balance; 0 = off.
    pub usage_interval_mins: u64,
    pub mcp: McpConfig,
    pub probe: ProbeConfig,
    /// Download tokens (HuggingFace, Civitai), shared by the plugins that declare them.
    pub tokens: Tokens,
    /// Installed plugins: whether each is enabled, and its settings.
    pub plugins: BTreeMap<String, PluginConfig>,
    /// Built-in plugins the user deleted: not installed again at startup.
    pub plugins_dismissed: Vec<String>,
    /// The OpenAI-compatible API: its tokens.
    pub openai: OpenAiConfig,
    /// The ComfyUI settings from before plugins (read only; `adopt_legacy` moves them).
    #[serde(rename = "comfy", skip_serializing)]
    old_comfy: Option<Value>,
    /// The download tokens' name before plugins (read only).
    #[serde(rename = "comfy_tokens", skip_serializing)]
    old_tokens: Option<Value>,
}

impl Default for AppConfig {
    fn default() -> Self {
        AppConfig {
            accounts: vec![Account::default_account()],
            task: Config::default(),
            webhook: WebhookConfig::default(),
            usage_interval_mins: 5,
            mcp: McpConfig::default(),
            probe: ProbeConfig::default(),
            tokens: Tokens::default(),
            plugins: BTreeMap::new(),
            plugins_dismissed: Vec::new(),
            openai: OpenAiConfig::default(),
            old_comfy: None,
            old_tokens: None,
        }
    }
}

/// The OpenAI-compatible API's settings (docs/chat-speech.md §3.2).
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(default)]
pub struct OpenAiConfig {
    pub tokens: Vec<ApiToken>,
}

/// One API token as stored: only its SHA-256 and its first 12 characters, never the token.
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(default)]
pub struct ApiToken {
    pub id: String,
    pub name: String,
    /// SHA-256 of the token, hex.
    pub hash: String,
    /// The first 12 characters of the token, for the list.
    pub prefix: String,
    /// Unix milliseconds.
    pub created: i64,
    /// Unix milliseconds; None while the token works.
    pub revoked_at: Option<i64>,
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
    let value: Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("配置文件 {} 解析失败（{e}），使用默认配置", path.display());
            return AppConfig::default();
        }
    };
    let mut shared_now = false;
    let mut cfg = if value.get("accounts").is_some() {
        let had_shared = value.get("task").is_some();
        match serde_json::from_value::<AppConfig>(value) {
            Ok(mut c) => {
                if !had_shared {
                    share_account_settings(&mut c);
                    shared_now = true;
                }
                c
            }
            Err(e) => {
                eprintln!("配置文件 {} 解析失败（{e}），使用默认配置", path.display());
                AppConfig::default()
            }
        }
    } else {
        // single-account layout from before multi-account support
        let task: Config = serde_json::from_value(value.clone()).unwrap_or_default();
        let mut account = Account::default_account();
        if let Some(mode) = value.get("auth_mode").cloned().and_then(|m| serde_json::from_value::<AuthMode>(m).ok()) {
            account.auth_mode = mode;
        }
        let webhook: WebhookConfig = value
            .get("webhook")
            .cloned()
            .and_then(|w| serde_json::from_value(w).ok())
            .unwrap_or_default();
        AppConfig { accounts: vec![account], task, webhook, ..AppConfig::default() }
    };
    let mut seen = HashSet::new();
    cfg.accounts.retain(|a| valid_account_id(&a.id) && seen.insert(a.id.clone()));
    if cfg.accounts.is_empty() {
        cfg.accounts.push(Account::default_account());
    }
    // the old names are only read: the next save writes the new ones (the migration saves at once)
    adopt_legacy(&mut cfg);
    if shared_now {
        // the file as it was stays next to it; the shared settings are written right away
        let backup = dir.join("config.json.before-shared");
        if !backup.exists() && std::fs::copy(&path, &backup).is_ok() {
            crate::state::restrict_permissions(&backup);
        }
        if let Err(e) = save(dir, &cfg) {
            eprintln!("保存合并后的配置失败：{e}");
        }
    }
    cfg
}

/// Make the shared settings from what each account had. Task: the default account's, with the
/// candidates of all accounts (the stronger machine first) and the shortest wait between rounds.
/// ComfyUI: the settings of the account with the most extra models, the default one on a tie
/// (taken over by the MOSS-Image plugin in `adopt_legacy`).
fn share_account_settings(cfg: &mut AppConfig) {
    let mut tasks: Vec<(bool, Config)> = Vec::new();
    let mut comfys: Vec<(bool, Value)> = Vec::new();
    for a in &mut cfg.accounts {
        let is_default = a.id == DEFAULT_ACCOUNT_ID;
        if let Some(v) = a.old_config.take() {
            // the sign-in mode was part of the task settings: it stays with the account
            if let Some(mode) = v.get("auth_mode").cloned().and_then(|m| serde_json::from_value::<AuthMode>(m).ok()) {
                a.auth_mode = mode;
            }
            tasks.push((is_default, serde_json::from_value(v).unwrap_or_default()));
        }
        if let Some(v) = a.old_comfy.take() {
            comfys.push((is_default, v));
        }
    }
    if let Some(base) = tasks.iter().find(|t| t.0).or(tasks.first()) {
        let mut task = base.1.clone();
        let mut merged: Vec<Candidate> = Vec::new();
        for (_, t) in &tasks {
            for c in &t.candidates {
                match merged.iter_mut().find(|m| m.kind == c.kind && m.model == c.model && m.high_mem == c.high_mem) {
                    Some(m) => m.enabled |= c.enabled,
                    None => merged.push(c.clone()),
                }
            }
        }
        merged.sort_by_key(merge_rank);
        task.candidates = merged;
        task.interval_secs = tasks.iter().map(|t| t.1.interval_secs).min().unwrap_or(task.interval_secs);
        cfg.task = task;
    }
    let models_of = |v: &Value| v.get("extra_models").and_then(Value::as_array).map(Vec::len).unwrap_or(0);
    if let Some((_, c)) = comfys.into_iter().max_by_key(|(is_default, c)| (models_of(c), *is_default)) {
        cfg.old_comfy = Some(c);
    }
}

/// Take over the settings kept under their names from before plugins: the download tokens
/// (`comfy_tokens`) and ComfyUI's extra models (`comfy.extra_models`, now the `extra_models`
/// setting of the MOSS-Image plugin). Values already under the new names win.
fn adopt_legacy(cfg: &mut AppConfig) {
    if let Some(old) = cfg.old_tokens.take() {
        let old: Tokens = serde_json::from_value(old).unwrap_or_default();
        if cfg.tokens.civitai.is_empty() {
            cfg.tokens.civitai = old.civitai;
        }
        if cfg.tokens.huggingface.is_empty() {
            cfg.tokens.huggingface = old.huggingface;
        }
    }
    let models = cfg.old_comfy.take().and_then(|v| v.get("extra_models").cloned()).filter(|m| {
        m.as_array().is_some_and(|a| !a.is_empty())
    });
    if let Some(models) = models {
        let entry = cfg.plugins.entry(LEGACY_PLUGIN.to_string()).or_default();
        entry.settings.entry("extra_models".to_string()).or_insert(models);
    }
}

/// Where a candidate goes when the accounts' lists are merged: the stronger machine first.
fn merge_rank(c: &Candidate) -> usize {
    const ORDER: [&str; 5] = ["H100", "G4", "A100", "L4", "T4"];
    match c.kind.as_str() {
        "gpu" => ORDER.iter().position(|m| *m == c.model).unwrap_or(ORDER.len()),
        "tpu" => ORDER.len() + 1,
        _ => ORDER.len() + 2,
    }
}

pub fn save(dir: &Path, cfg: &AppConfig) -> std::io::Result<()> {
    let path = config_path(dir);
    let tmp = dir.join("config.json.tmp");
    let json = serde_json::to_string_pretty(cfg).map_err(std::io::Error::other)?;
    std::fs::write(&tmp, json)?;
    crate::state::restrict_permissions(&tmp);
    std::fs::rename(&tmp, &path)
}
