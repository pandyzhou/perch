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

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(default)]
pub struct Candidate {
    /// "cpu" | "gpu" | "tpu"
    pub kind: String,
    pub model: String,
    pub high_mem: bool,
    pub enabled: bool,
    /// The account that grabs with this row (its id). Empty only in a config from before rows had
    /// accounts: such a row is the default account's (load and validate fill it in).
    pub account: String,
}

impl Default for Candidate {
    fn default() -> Self {
        Candidate { kind: "gpu".into(), model: "A100".into(), high_mem: false, enabled: true, account: String::new() }
    }
}

impl Candidate {
    /// Whether the account `id` grabs with this row: enabled, and given to it.
    pub fn applies_to(&self, id: &str) -> bool {
        self.enabled && (self.account == id || (self.account.is_empty() && id == DEFAULT_ACCOUNT_ID))
    }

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

/// The admin can retrieve the same MCP token on every visit.
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(from = "StoredMcp")]
pub struct McpConfig {
    pub token: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub legacy_token_hash: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct StoredMcp {
    token: String,
    legacy_token_hash: String,
    // Older panels stored only the hash. Never promote a restricted or disabled client.
    enabled: bool,
    token_hash: String,
    allow_query: bool,
    allow_control: bool,
    allow_exec: bool,
    allow_config: bool,
}

impl From<StoredMcp> for McpConfig {
    fn from(old: StoredMcp) -> Self {
        let legacy_token_hash = if old.token.is_empty() && old.enabled
            && old.allow_query && old.allow_control && old.allow_exec && old.allow_config {
            old.token_hash
        } else {
            old.legacy_token_hash
        };
        Self { token: old.token, legacy_token_hash }
    }
}

impl McpConfig {
    pub fn new_token() -> String {
        format!("cgm_{}", crate::auth::random_token(40))
    }

    pub fn accepts(&self, token: &str) -> bool {
        if token.is_empty() {
            return false;
        }
        crate::auth::ct_eq(token.as_bytes(), self.token.as_bytes())
            || (!self.legacy_token_hash.is_empty()
                && crate::auth::ct_eq(crate::auth::sha256_hex(token.as_bytes()).as_bytes(), self.legacy_token_hash.as_bytes()))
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
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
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
    /// Value for COLAB_CLI_ASSIGN_RETRIES (the CLI's own internal retries).
    pub cli_assign_retries: u32,
    pub keepalive_enabled: bool,
    pub keepalive_interval_secs: u64,
    pub regrab_on_lost: bool,
    /// On a GPU machine, run a small model on the GPU now and then while no other program uses it
    /// (src/gpu_warm.py: started on arrival, kept in step with this by every keep-alive round).
    pub gpu_warm: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            candidates: vec![
                Candidate { kind: "gpu".into(), model: "A100".into(), ..Candidate::default() },
                Candidate { kind: "gpu".into(), model: "L4".into(), ..Candidate::default() },
            ],
            interval_secs: 120,
            jitter_secs: 30,
            max_rounds: 0,
            attempt_timeout_secs: 300,
            cli_assign_retries: 0,
            keepalive_enabled: true,
            keepalive_interval_secs: 300,
            regrab_on_lost: false,
            gpu_warm: true,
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
        for c in &mut self.candidates {
            c.kind = c.kind.to_lowercase();
            c.account = c.account.trim().to_string();
            if c.account.is_empty() {
                c.account = DEFAULT_ACCOUNT_ID.to_string();
            }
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
    /// installed copy whose signature still equals it was never edited (plugins::update_unedited_builtins).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub builtin_sig: Option<String>,
}

impl Default for PluginConfig {
    fn default() -> Self {
        PluginConfig { enabled: true, settings: Map::new(), builtin_sig: None }
    }
}

/// A Colab login: the machines and compute units of one Google account. The task and plugin
/// settings are shared by all accounts.
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Account {
    pub id: String,
    pub name: String,
    /// How the colab CLI signs in for this account.
    #[serde(default)]
    pub auth_mode: AuthMode,
}

impl Account {
    pub fn new(id: &str, name: &str) -> Self {
        Account { id: id.into(), name: name.into(), auth_mode: AuthMode::default() }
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
    /// The 设置 tab: panel-wide preferences.
    pub settings: Settings,
}

impl Default for AppConfig {
    fn default() -> Self {
        AppConfig {
            accounts: vec![Account::default_account()],
            task: Config::default(),
            usage_interval_mins: 5,
            mcp: McpConfig::default(),
            probe: ProbeConfig::default(),
            tokens: Tokens::default(),
            plugins: BTreeMap::new(),
            plugins_dismissed: Vec::new(),
            openai: OpenAiConfig::default(),
            settings: Settings::default(),
        }
    }
}

/// The panel-wide preferences of the 设置 tab. A missing key takes its default.
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(default)]
pub struct Settings {
    /// New results of the pages go straight into the 素材库, without 放入素材库 / 丢弃 (the pages read it).
    pub auto_keep: bool,
    /// The 扩写 of the plugin pages: the outside model and the instruction (crate::expand).
    pub expand: ExpandSettings,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { auto_keep: true, expand: ExpandSettings::default() }
    }
}

/// The 扩写 of the plugin pages (the 设置 tab): the outside model, and the instruction every 扩写 follows.
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Default)]
#[serde(default)]
pub struct ExpandSettings {
    /// "openai" (Chat Completions) or "anthropic" (Messages); empty is "openai".
    pub kind: String,
    /// The service's address, e.g. https://api.deepseek.com/v1 or https://api.anthropic.com.
    pub base_url: String,
    pub model: String,
    /// Kept on the panel: a page sees whether it is set and its end only (expand::settings_view).
    pub api_key: String,
    /// The instruction of every 扩写, the machine's model's too; empty: expand::DEFAULT_SYSTEM.
    pub system: String,
}

/// The OpenAI-compatible API's settings (docs/architecture.md).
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

// serde_json::Value normally keeps just the last value of a repeated key.
// That is unsafe for snapshots: e.g. a later entry for the same account could
// erase its machines. Preserve serde's JSON decoding, but reject duplicates
// before choosing the old or the multi-account layout.
struct UniqueJson(Value);

impl<'de> Deserialize<'de> for UniqueJson {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Reader;
        impl<'de> serde::de::Visitor<'de> for Reader {
            type Value = UniqueJson;

            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("JSON with unique keys")
            }

            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<UniqueJson, A::Error> {
                let mut fields = Map::new();
                while let Some((key, UniqueJson(value))) = map.next_entry::<String, UniqueJson>()? {
                    if fields.insert(key, value).is_some() {
                        return Err(serde::de::Error::custom("duplicate key"));
                    }
                }
                Ok(UniqueJson(Value::Object(fields)))
            }

            fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut seq: A) -> Result<UniqueJson, A::Error> {
                let mut items = Vec::new();
                while let Some(UniqueJson(value)) = seq.next_element()? {
                    items.push(value);
                }
                Ok(UniqueJson(Value::Array(items)))
            }

            fn visit_bool<E>(self, v: bool) -> Result<UniqueJson, E> { Ok(UniqueJson(v.into())) }
            fn visit_i64<E>(self, v: i64) -> Result<UniqueJson, E> { Ok(UniqueJson(v.into())) }
            fn visit_u64<E>(self, v: u64) -> Result<UniqueJson, E> { Ok(UniqueJson(v.into())) }
            fn visit_f64<E>(self, v: f64) -> Result<UniqueJson, E> { Ok(UniqueJson(v.into())) }
            fn visit_str<E>(self, v: &str) -> Result<UniqueJson, E> { Ok(UniqueJson(v.into())) }
            fn visit_unit<E>(self) -> Result<UniqueJson, E> { Ok(UniqueJson(Value::Null)) }
        }
        d.deserialize_any(Reader)
    }
}

/// Only a genuinely absent file is a first start. Never print a serde data error:
/// it can contain part of a credential or of a deployment's configuration.
pub(crate) fn read_object(path: &Path) -> anyhow::Result<Option<Map<String, Value>>> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound
            && matches!(std::fs::symlink_metadata(path), Err(e) if e.kind() == std::io::ErrorKind::NotFound) => return Ok(None),
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => anyhow::bail!("无权读取 {}：{e}", path.display()),
        Err(e) => anyhow::bail!("无法读取 {}：{e}", path.display()),
    };
    let UniqueJson(value) = serde_json::from_slice(&bytes).map_err(|e| {
        let reason = if e.is_data() { "结构不兼容：字段重复" } else { "JSON 损坏" };
        anyhow::anyhow!("{} {reason}（第 {} 行，第 {} 列），请检查原文件", path.display(), e.line(), e.column())
    })?;
    let Value::Object(fields) = value else { anyhow::bail!("{} 结构不兼容：顶层应为对象", path.display()) };
    Ok(Some(fields))
}

pub fn load(dir: &Path) -> anyhow::Result<AppConfig> {
    let path = config_path(dir);
    let Some(fields) = read_object(&path)? else { return Ok(AppConfig::default()) };
    // An older config can omit fields, but a different document must not silently become defaults.
    let known = serde_json::to_value(AppConfig::default())?;
    anyhow::ensure!(fields.is_empty() || fields.keys().any(|k| known.get(k).is_some()),
        "{} 结构不兼容：没有可识别的配置项", path.display());
    // serde can also read a struct as a sequence, including an empty list
    // of fields. Do not turn a malformed task into the default candidates.
    for (key, value) in &fields {
        if known.get(key).is_some_and(Value::is_object) && !value.is_object() {
            anyhow::bail!("{} 结构不兼容：{key} 应为对象", path.display());
        }
    }
    let mut cfg: AppConfig = serde_json::from_value(Value::Object(fields))
        .map_err(|_| anyhow::anyhow!("{} 结构不兼容：请检查账号、任务和插件配置", path.display()))?;
    let mut seen = HashSet::new();
    for a in &cfg.accounts {
        anyhow::ensure!(valid_account_id(&a.id) && seen.insert(&a.id), "{} 结构不兼容：账号 ID 无效或重复", path.display());
    }
    // a candidate row from before rows had accounts is the default account's
    for c in &mut cfg.task.candidates {
        if c.account.trim().is_empty() {
            c.account = DEFAULT_ACCOUNT_ID.to_string();
        }
    }
    if cfg.accounts.is_empty() {
        cfg.accounts.push(Account::default_account());
    }
    Ok(cfg)
}

pub fn save(dir: &Path, cfg: &AppConfig) -> std::io::Result<()> {
    let path = config_path(dir);
    let tmp = dir.join("config.json.tmp");
    let json = serde_json::to_string_pretty(cfg).map_err(std::io::Error::other)?;
    std::fs::write(&tmp, json)?;
    crate::state::restrict_permissions(&tmp);
    std::fs::rename(&tmp, &path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_upgrade_keeps_only_enabled_full_access_tokens() {
        let old = "previous-token";
        let settings = serde_json::json!({
            "enabled": true, "token_hash": crate::auth::sha256_hex(old.as_bytes()),
            "allow_query": true, "allow_control": true, "allow_exec": true, "allow_config": true,
        });
        for key in ["enabled", "allow_query", "allow_control", "allow_exec", "allow_config"] {
            let mut restricted = settings.clone();
            restricted[key] = Value::Bool(false);
            let cfg: McpConfig = serde_json::from_value(restricted).unwrap();
            assert!(!cfg.accepts(old));
            assert!(!cfg.accepts(""));
        }
        let mut cfg: McpConfig = serde_json::from_value(settings).unwrap();
        cfg.token = McpConfig::new_token();
        let saved = serde_json::to_value(&cfg).unwrap();
        assert!(saved.get("allow_exec").is_none());
        let restored: McpConfig = serde_json::from_value(saved).unwrap();
        assert!(restored.accepts(old));
        assert!(restored.accepts(&cfg.token));
        assert!(!restored.accepts("different-token"));
    }

    /// A config.json from before the 设置 tab has no `settings`: results then go straight to the 素材库.
    #[test]
    fn missing_settings_mean_auto_keep() {
        let c: AppConfig = serde_json::from_str(r#"{"accounts": []}"#).unwrap();
        assert!(c.settings.auto_keep);
        let s: Settings = serde_json::from_str("{}").unwrap();
        assert!(s.auto_keep);
        let off: Settings = serde_json::from_str(r#"{"auto_keep": false}"#).unwrap();
        assert!(!off.auto_keep);
    }

    /// A task from before `gpu_warm` existed keeps the GPU busy, like a new one.
    #[test]
    fn a_task_without_gpu_warm_reads_as_on() {
        let old: Config = serde_json::from_str(r#"{"interval_secs": 120}"#).unwrap();
        assert!(old.gpu_warm);
        let off: Config = serde_json::from_str(r#"{"gpu_warm": false}"#).unwrap();
        assert!(!off.gpu_warm);
    }

    /// Each candidate row is one account's; a row from before rows had accounts is the default one's.
    #[test]
    fn a_candidate_row_is_its_accounts() {
        let old: Candidate = serde_json::from_str(r#"{"kind": "gpu", "model": "L4", "enabled": true}"#).unwrap();
        assert_eq!(old.account, "");
        assert!(old.applies_to(DEFAULT_ACCOUNT_ID) && !old.applies_to("a1"));
        let mine = Candidate { account: "a1".into(), ..Candidate::default() };
        assert!(mine.applies_to("a1") && !mine.applies_to(DEFAULT_ACCOUNT_ID));
        let off = Candidate { enabled: false, ..mine.clone() };
        assert!(!off.applies_to("a1"));
        // saving names the account: trimmed, the default one when none is given
        let mut cfg = Config {
            candidates: vec![Candidate { account: "  a1 ".into(), ..Candidate::default() }, Candidate::default()],
            ..Config::default()
        };
        cfg.validate().unwrap();
        assert_eq!(cfg.candidates[0].account, "a1");
        assert_eq!(cfg.candidates[1].account, DEFAULT_ACCOUNT_ID);
        let back: Candidate = serde_json::from_value(serde_json::to_value(&mine).unwrap()).unwrap();
        assert_eq!(back.account, "a1");
    }

    /// Loading a config.json whose rows name no account gives them to the default account.
    #[test]
    fn loading_gives_old_rows_to_the_default_account() {
        let dir = std::env::temp_dir().join(format!("cg-cfg-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let text = r#"{ "accounts": [], "task": { "candidates": [
            { "kind": "gpu", "model": "L4", "enabled": true },
            { "kind": "gpu", "model": "A100", "enabled": true, "account": "a1" } ] } }"#;
        std::fs::write(dir.join("config.json"), text).unwrap();
        let cfg = load(&dir).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        let who: Vec<&str> = cfg.task.candidates.iter().map(|c| c.account.as_str()).collect();
        assert_eq!(who, vec![DEFAULT_ACCOUNT_ID, "a1"]);
    }
}
