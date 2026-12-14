//! Plugins on the panel (`data/plugins/<id>/`): their description (`plugin.yaml`) and its
//! checks, install from a zip or a link, export, built-in plugins, editing in the panel,
//! settings, download tokens and extra models, and what a deployment resolves to (the
//! `DeployConfig` the machine agent gets). Nothing here knows a particular plugin.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fmt,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex},
    time::{Duration, UNIX_EPOCH},
};

use serde::{
    de::{MapAccess, Visitor},
    Deserialize, Deserializer, Serialize,
};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::{
    auth,
    config::{AppConfig, ExtraModel, PluginConfig, Tokens},
    page,
    state::AppState,
};

pub const MANIFEST: &str = "plugin.yaml";
const MAX_FILES: usize = 2000;
const MAX_TOTAL: u64 = 50 << 20;
/// Text files can be edited in the panel up to this size.
const MAX_TEXT: u64 = 2 << 20;
const MAX_PATH: usize = 200;
/// The download tokens a plugin may declare.
pub const TOKEN_NAMES: [&str; 2] = ["huggingface", "civitai"];
/// Ids that would collide with the panel's own addresses under /api/plugins/.
const RESERVED_IDS: [&str; 7] = ["install", "machines", "deploy", "stop", "log", "agent", "builtin"];
const PLUGIN_KINDS: [&str; 4] = ["image", "chat", "speech", "other"];
const SETTING_TYPES: [&str; 7] = ["text", "textarea", "number", "bool", "select", "secret", "models"];
const MAX_MODELS: usize = 50;

// ---------- plugin.yaml ----------

/// An empty YAML value (`key:` with nothing after it) reads as the default.
fn nullable<'de, D, T>(d: D) -> Result<T, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de> + Default,
{
    Ok(Option::<T>::deserialize(d)?.unwrap_or_default())
}

/// A YAML mapping of text to text, in the order written.
#[derive(Clone, Debug, Default)]
pub struct Pairs(pub Vec<(String, String)>);

impl<'de> Deserialize<'de> for Pairs {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct PairsVisitor;
        impl<'de> Visitor<'de> for PairsVisitor {
            type Value = Pairs;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a mapping of names to text")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Pairs, A::Error> {
                let mut out = Vec::new();
                while let Some((k, v)) = map.next_entry::<String, String>()? {
                    out.push((k, v));
                }
                Ok(Pairs(out))
            }
        }
        d.deserialize_map(PairsVisitor)
    }
}

fn default_gpu() -> String {
    "required".into()
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub kind: String,
    pub description: Option<String>,
    pub author: Option<String>,
    #[serde(default = "default_gpu")]
    pub gpu: String,
    #[serde(default)]
    pub vram_gb: f64,
    #[serde(default, deserialize_with = "nullable")]
    pub variants: Vec<Variant>,
    #[serde(default, deserialize_with = "nullable")]
    pub tokens: Vec<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub downloads: Vec<Download>,
    #[serde(default, deserialize_with = "nullable")]
    pub settings: Vec<Setting>,
    #[serde(default, deserialize_with = "nullable")]
    pub machine: Machine,
    #[serde(default, deserialize_with = "nullable")]
    pub syncs: Vec<SyncDecl>,
    pub web_ui: Option<WebUi>,
    /// The page as written; `check_manifest` reads it again with its types into `spec`, so its
    /// errors do not hide the rest of the plugin.
    pub page: Option<Value>,
    /// The service speaks OpenAI's API (docs/architecture.md).
    pub api: Option<Api>,
    /// While set, the plugin cannot be deployed: the text says why (one line, at most 300 characters).
    pub placeholder: Option<String>,
    /// The page with its types (docs/architecture.md), when `page:` reads.
    #[serde(skip)]
    pub spec: Option<page::Page>,
}

const API_KINDS: [&str; 1] = ["openai-chat"];
const API_CAPS: [&str; 2] = ["llamacpp", "none"];
const DEFAULT_API_PATH: &str = "/v1";
const DEFAULT_IMAGE_PX: u32 = 1536;

/// `api:` of plugin.yaml: what the plugin's service speaks.
#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Api {
    /// Empty only when `kind` is missing: `check_api` refuses that (an empty `api: {}` is dropped
    /// when the manifest is read).
    #[serde(default)]
    pub kind: String,
    /// Base path on the service (default `/v1`).
    pub path: Option<String>,
    /// `llamacpp` or `none` (default).
    pub caps: Option<String>,
    /// A `text` setting whose deployed value is the model id.
    pub model_setting: Option<String>,
    /// Offered through the panel's `/v1` (default true).
    pub expose: Option<bool>,
    /// With `caps: none`: whether pictures may be sent (default false).
    pub vision: Option<bool>,
    /// Long side of the pictures sent, 256-4096 (default 1536).
    pub image_max_px: Option<u32>,
}

// used by chat.rs and openai.rs (docs/architecture.md)
impl Api {
    pub fn path(&self) -> &str {
        self.path.as_deref().unwrap_or(DEFAULT_API_PATH)
    }

    pub fn caps(&self) -> &str {
        self.caps.as_deref().unwrap_or("none")
    }

    pub fn expose(&self) -> bool {
        self.expose.unwrap_or(true)
    }

    pub fn vision(&self) -> bool {
        self.vision.unwrap_or(false)
    }

    pub fn image_max_px(&self) -> u32 {
        self.image_max_px.unwrap_or(DEFAULT_IMAGE_PX)
    }

    /// As `GET /api/plugins` shows it: every key, defaults filled in.
    fn json(&self) -> Value {
        json!({
            "kind": self.kind,
            "path": self.path(),
            "caps": self.caps(),
            "model_setting": self.model_setting,
            "expose": self.expose(),
            "vision": self.vision(),
            "image_max_px": self.image_max_px(),
        })
    }
}

/// The `api:` of an installed plugin, when its plugin.yaml reads and has one.
pub fn api_of(inst: &Installed) -> Option<&Api> {
    inst.manifest.as_ref()?.api.as_ref()
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Variant {
    pub id: String,
    pub name: Option<String>,
    #[serde(default)]
    pub vram_gb: f64,
    pub when: Option<When>,
    #[serde(default, deserialize_with = "nullable")]
    pub env: BTreeMap<String, String>,
    #[serde(default, deserialize_with = "nullable")]
    pub downloads: Vec<Download>,
}

impl Variant {
    pub fn display_name(&self) -> String {
        self.name.clone().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| self.id.clone())
    }
}

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct When {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gpu: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_vram_gb: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_vram_gb: Option<f64>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Download {
    pub url: String,
    pub path: String,
    pub size: Option<u64>,
    pub sha256: Option<String>,
    pub when: Option<String>,
    pub name: Option<String>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Setting {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub label: Option<String>,
    pub help: Option<String>,
    pub default: Option<Value>,
    #[serde(default)]
    pub required: bool,
    pub applies: Option<String>,
    pub options: Option<Vec<Value>>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    pub folders: Option<Pairs>,
    pub default_folder: Option<String>,
    /// text only: a non-empty value must match (regex crate syntax).
    pub pattern: Option<String>,
    /// text only: what the page says when the value does not match.
    pub pattern_message: Option<String>,
}

impl Setting {
    pub fn label(&self) -> String {
        self.label.clone().filter(|l| !l.trim().is_empty()).unwrap_or_else(|| self.id.clone())
    }

    /// Sent to running machines at once (a `models` setting always is).
    pub fn live(&self) -> bool {
        self.kind == "models" || self.applies.as_deref() == Some("live")
    }

    pub(crate) fn folder_list(&self) -> Vec<(String, String)> {
        self.folders.as_ref().map(|p| p.0.clone()).unwrap_or_default()
    }

    fn default_folder(&self) -> Option<String> {
        self.default_folder.clone().or_else(|| self.folder_list().first().map(|f| f.0.clone()))
    }
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct Machine {
    pub setup: Option<String>,
    pub start: Option<String>,
    pub health: Option<String>,
    pub ready_timeout: Option<u64>,
    pub background: Option<String>,
    pub restart: Option<bool>,
    pub stop_timeout: Option<u64>,
    #[serde(default, deserialize_with = "nullable")]
    pub env: BTreeMap<String, String>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SyncDecl {
    pub name: String,
    pub path: String,
    pub mode: String,
    pub restore: Option<String>,
    pub max_file_mb: Option<u64>,
    #[serde(default, deserialize_with = "nullable")]
    pub exclude: Vec<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub kinds: Vec<String>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct WebUi {
    pub title: Option<String>,
    pub path: Option<String>,
    #[serde(default)]
    pub mirror: bool,
    pub mirror_skip: Option<Vec<String>>,
}

impl WebUi {
    fn start_path(&self) -> String {
        self.path.clone().filter(|p| !p.is_empty()).unwrap_or_else(|| "/".into())
    }

    fn skip(&self) -> Vec<String> {
        self.mirror_skip.clone().unwrap_or_else(|| vec!["/api/".into()])
    }
}

// ---------- names ----------

/// `[a-z0-9][a-z0-9-]{1,39}`: a plugin id.
pub fn valid_id(id: &str) -> bool {
    let b = id.as_bytes();
    (2..=40).contains(&b.len())
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// `[a-z0-9][a-z0-9_-]{0,31}`: a variant id or a sync name.
pub fn valid_short(s: &str) -> bool {
    let b = s.as_bytes();
    (1..=32).contains(&b.len())
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-' || *c == b'_')
}

/// `[a-z][a-z0-9_]{0,39}`: a setting id.
fn valid_setting_id(s: &str) -> bool {
    let b = s.as_bytes();
    (1..=40).contains(&b.len())
        && b[0].is_ascii_lowercase()
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
}

fn valid_env_name(s: &str) -> bool {
    let b = s.as_bytes();
    (1..=100).contains(&b.len())
        && (b[0].is_ascii_alphabetic() || b[0] == b'_')
        && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_')
}

/// A relative path inside a plugin package.
pub fn check_rel_path(rel: &str) -> Result<(), String> {
    if rel.is_empty() {
        return Err("路径为空".into());
    }
    if rel.len() > MAX_PATH {
        return Err(format!("路径太长（上限 {MAX_PATH} 字节）：{rel}"));
    }
    if rel.chars().any(char::is_control) {
        return Err(format!("路径里不能有控制字符：{}", rel.escape_debug()));
    }
    if rel.starts_with('/') || rel.contains('\\') || rel.split('/').any(|p| p.is_empty() || p == "." || p == "..") {
        return Err(format!("只能用相对路径，不能有 ..：{rel}"));
    }
    Ok(())
}

// ---------- checks ----------

/// A problem in a plugin's files, with where it is.
#[derive(Serialize, Clone, Debug)]
pub struct Problem {
    pub file: String,
    pub line: usize,
    pub column: usize,
    /// The YAML path, e.g. `variants[1].id`.
    pub path: String,
    pub message: String,
}

impl Problem {
    fn whole(message: String) -> Self {
        Problem { file: MANIFEST.into(), line: 1, column: 1, path: String::new(), message }
    }

    pub fn text(&self) -> String {
        let at = if self.path.is_empty() { String::new() } else { format!("，{}", self.path) };
        format!("{} 第 {} 行第 {} 列{at}：{}", self.file, self.line, self.column, self.message)
    }
}

/// One line for an error answer: the first problem, and how many more there are.
pub fn problems_error(problems: &[Problem]) -> String {
    match problems {
        [] => "插件文件有错误".into(),
        [one] => one.text(),
        [first, rest @ ..] => format!("{}（另有 {} 处错误）", first.text(), rest.len()),
    }
}

static AT_POS: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r" at (?:line \d+ column \d+|position \d+)").unwrap());
static PATH_PREFIX: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"^([A-Za-z0-9_\-.\[\]?]+): (.*)$").unwrap());
static UNKNOWN_FIELD: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"^unknown field `([^`]*)`, expected (.*)$").unwrap());
static UNKNOWN_VARIANT: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"^unknown variant `([^`]*)`, expected (.*)$").unwrap());
static MISSING_FIELD: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"^missing field `([^`]*)`$").unwrap());
static DUPLICATE_FIELD: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"^duplicate field `([^`]*)`$").unwrap());
static INVALID: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"^invalid (type|value|length): (.*), expected (.*)$").unwrap());

fn expected_list(s: &str) -> String {
    s.trim_start_matches("one of ").replace('`', "").replace(" or ", "、")
}

/// The parser's message in Chinese, as far as its form is known.
pub(crate) fn translate(msg: &str) -> String {
    if let Some(c) = UNKNOWN_FIELD.captures(msg) {
        return format!("不认识的键「{}」（可用的键：{}）", &c[1], expected_list(&c[2]));
    }
    if let Some(c) = UNKNOWN_VARIANT.captures(msg) {
        return format!("取值「{}」不对（可选：{}）", &c[1], expected_list(&c[2]));
    }
    if let Some(c) = MISSING_FIELD.captures(msg) {
        return format!("缺少必填的键「{}」", &c[1]);
    }
    if let Some(c) = DUPLICATE_FIELD.captures(msg) {
        return format!("键「{}」重复了", &c[1]);
    }
    if let Some(c) = INVALID.captures(msg) {
        let what = match &c[1] {
            "type" => "类型不对",
            "length" => "长度不对",
            _ => "取值不对",
        };
        return format!("{what}：写的是 {}，应为 {}", &c[2], &c[3]);
    }
    format!("YAML 格式错误：{msg}")
}

fn parse_problem(e: &serde_yaml::Error) -> Problem {
    let (line, column) = e.location().map(|l| (l.line(), l.column())).unwrap_or((1, 1));
    let raw = AT_POS.replace_all(&e.to_string(), "").into_owned();
    let (path, msg) = match PATH_PREFIX.captures(&raw) {
        Some(c) => (c[1].to_string(), c[2].to_string()),
        None => (String::new(), raw.clone()),
    };
    Problem { file: MANIFEST.into(), line: line.max(1), column: column.max(1), path, message: translate(&msg) }
}

#[derive(Default)]
struct Checker {
    out: Vec<(String, String)>,
}

impl Checker {
    fn err(&mut self, path: impl Into<String>, msg: impl Into<String>) {
        self.out.push((path.into(), msg.into()));
    }
}

fn check_text(c: &mut Checker, path: &str, what: &str, v: &str, max: usize) {
    if v.trim().is_empty() {
        c.err(path, format!("{what}不能为空"));
    } else if v.chars().count() > max {
        c.err(path, format!("{what}最多 {max} 个字符"));
    } else if v.chars().any(char::is_control) {
        c.err(path, format!("{what}里不能有控制字符"));
    }
}

fn check_https(c: &mut Checker, path: &str, url: &str) {
    match reqwest::Url::parse(url.trim()) {
        Ok(u) if u.scheme() == "https" && u.host_str().is_some() => {}
        Ok(_) => c.err(path, "只能用 https 链接"),
        Err(_) => c.err(path, "链接格式不对"),
    }
}

fn check_machine_path(c: &mut Checker, path: &str, p: &str) {
    if p.trim().is_empty() {
        c.err(path, "路径不能为空");
    } else if p.split('/').any(|part| part == "..") {
        c.err(path, "路径里不能有 ..");
    } else if p.chars().any(char::is_control) {
        c.err(path, "路径里不能有控制字符");
    }
}

fn check_env(c: &mut Checker, path: &str, env: &BTreeMap<String, String>) {
    for k in env.keys() {
        if !valid_env_name(k) {
            c.err(format!("{path}.{k}"), "环境变量名只能用字母、数字和 _，不能以数字开头");
        } else if k.starts_with("CG_") {
            c.err(format!("{path}.{k}"), "CG_ 开头的环境变量由代理程序设置，不能在这里写");
        }
    }
}

fn check_vram(c: &mut Checker, path: &str, v: f64) {
    if !v.is_finite() || !(0.0..=1000.0).contains(&v) {
        c.err(path, "显存要在 0～1000 GB 之间");
    }
}

fn check_downloads(c: &mut Checker, base: &str, list: &[Download]) {
    for (i, d) in list.iter().enumerate() {
        let p = format!("{base}[{i}]");
        check_https(c, &format!("{p}.url"), &d.url);
        check_machine_path(c, &format!("{p}.path"), &d.path);
        if let Some(h) = d.sha256.as_deref().filter(|h| !h.is_empty()) {
            if h.len() != 64 || !h.chars().all(|ch| ch.is_ascii_hexdigit()) {
                c.err(format!("{p}.sha256"), "sha256 应为 64 位十六进制");
            }
        }
        if let Some(w) = d.when.as_deref() {
            if w != "start" && w != "background" {
                c.err(format!("{p}.when"), "when 只能是 start 或 background");
            }
        }
        if d.name.as_deref().is_some_and(|n| n.chars().count() > 100) {
            c.err(format!("{p}.name"), "名称最多 100 个字符");
        }
    }
}

/// A select option as (value, label): a plain value, or `{value, label}`.
fn select_option(v: &Value) -> Result<(String, String), String> {
    if let Some(t) = scalar_text(v) {
        return Ok((t.clone(), t));
    }
    let o = v.as_object().ok_or("选项应为文字或 {value, label}")?;
    if let Some(k) = o.keys().find(|k| *k != "value" && *k != "label") {
        return Err(format!("选项里不认识的键「{k}」（可用的键：value、label）"));
    }
    let value = o.get("value").and_then(scalar_text).ok_or("选项缺少 value")?;
    let label = o.get("label").and_then(scalar_text).unwrap_or_else(|| value.clone());
    Ok((value, label))
}

fn select_options(s: &Setting) -> Vec<(String, String)> {
    s.options.iter().flatten().filter_map(|v| select_option(v).ok()).collect()
}

fn scalar_text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

/// A text setting's `pattern` compiles with the regex crate; `pattern_message` goes with it.
fn check_pattern(c: &mut Checker, p: &str, s: &Setting) {
    if let Some(re) = s.pattern.as_deref() {
        if regex::Regex::new(re).is_err() {
            c.err(format!("{p}.pattern"), format!("正则表达式「{re}」用不了：请用简单一点的写法（不支持向前、向后查找和反向引用）"));
        }
    }
    if let Some(msg) = s.pattern_message.as_deref() {
        check_text(c, &format!("{p}.pattern_message"), "pattern_message ", msg, 300);
        if s.pattern.is_none() {
            c.err(format!("{p}.pattern_message"), "pattern_message 要和 pattern 一起写");
        }
    }
}

/// `api:` (docs/architecture.md).
fn check_api(c: &mut Checker, m: &Manifest) {
    let Some(a) = &m.api else { return };
    if a.kind.is_empty() {
        c.err("api", "缺少必填的键「kind」");
        return;
    }
    if !API_KINDS.contains(&a.kind.as_str()) {
        c.err("api.kind", "api.kind 只能是 openai-chat");
    }
    if let Some(p) = a.path.as_deref() {
        if !p.starts_with('/') || p.contains("..") || p.contains('?') || p.contains('#') {
            c.err("api.path", "api.path 要以 / 开头，不能有 ..、? 或 #");
        }
    }
    if a.caps.as_deref().is_some_and(|k| !API_CAPS.contains(&k)) {
        c.err("api.caps", "api.caps 只能是 llamacpp 或 none");
    }
    if let Some(id) = a.model_setting.as_deref() {
        if !m.settings.iter().any(|s| s.id == id && s.kind == "text") {
            c.err("api.model_setting", "api.model_setting 要是一个 text 类型的设置");
        }
    }
    if a.image_max_px.is_some_and(|n| !(256..=4096).contains(&n)) {
        c.err("api.image_max_px", "image_max_px 要在 256～4096 之间");
    }
    if m.machine.start.is_none() {
        c.err("api", "有 api 就要有 machine.start（接口由服务提供）");
    }
    if a.vision == Some(true) && a.caps() != "none" {
        c.err("api.vision", "vision 只用于 caps: none");
    }
}

fn check_setting(c: &mut Checker, p: &str, s: &Setting) {
    if !valid_setting_id(&s.id) {
        c.err(format!("{p}.id"), "设置 id 只能用小写字母、数字和 _，以字母开头，最多 40 个字符");
    }
    if !SETTING_TYPES.contains(&s.kind.as_str()) {
        c.err(format!("{p}.type"), format!("type 只能是 {}", SETTING_TYPES.join("、")));
        return;
    }
    if let Some(l) = &s.label {
        check_text(c, &format!("{p}.label"), "label ", l, 40);
    }
    if let Some(a) = s.applies.as_deref() {
        if a != "deploy" && a != "live" {
            c.err(format!("{p}.applies"), "applies 只能是 deploy 或 live");
        }
    }
    let is = |k: &str| s.kind == k;
    if s.options.is_some() && !is("select") {
        c.err(format!("{p}.options"), "options 只用于 select 类型");
    }
    if (s.folders.is_some() || s.default_folder.is_some()) && !is("models") {
        c.err(format!("{p}.folders"), "folders 和 default_folder 只用于 models 类型");
    }
    if (s.min.is_some() || s.max.is_some() || s.step.is_some()) && !is("number") {
        c.err(format!("{p}.min"), "min、max、step 只用于 number 类型");
    }
    if (s.pattern.is_some() || s.pattern_message.is_some()) && !is("text") {
        c.err(format!("{p}.pattern"), "pattern 只用于 text 类型");
    } else {
        check_pattern(c, p, s);
    }
    let mut values = Vec::new();
    if is("select") {
        let opts = s.options.as_deref().unwrap_or_default();
        if opts.is_empty() {
            c.err(format!("{p}.options"), "select 类型要有 options");
        }
        for (j, o) in opts.iter().enumerate() {
            match select_option(o) {
                Ok((v, _)) if values.contains(&v) => c.err(format!("{p}.options[{j}]"), format!("选项「{v}」重复了")),
                Ok((v, _)) => values.push(v),
                Err(e) => c.err(format!("{p}.options[{j}]"), e),
            }
        }
    }
    if is("number") {
        if let (Some(min), Some(max)) = (s.min, s.max) {
            if min > max {
                c.err(format!("{p}.min"), "min 不能大于 max");
            }
        }
        if s.step.is_some_and(|st| st <= 0.0) {
            c.err(format!("{p}.step"), "step 要大于 0");
        }
    }
    if is("models") {
        let folders = s.folder_list();
        if folders.is_empty() {
            c.err(format!("{p}.folders"), "models 类型要有 folders（文件夹选项 → 机器上的路径）");
        }
        let mut seen = HashSet::new();
        for (k, v) in &folders {
            if k.is_empty() || k.contains('/') || !seen.insert(k.clone()) {
                c.err(format!("{p}.folders.{k}"), "文件夹选项的名字不能为空、不能有 /、不能重复");
            }
            check_machine_path(c, &format!("{p}.folders.{k}"), v);
        }
        if let Some(d) = &s.default_folder {
            if !folders.iter().any(|f| f.0 == *d) {
                c.err(format!("{p}.default_folder"), format!("default_folder「{d}」不在 folders 里"));
            }
        }
    }
    if let Some(d) = &s.default {
        let ok = match s.kind.as_str() {
            "text" | "textarea" => d.is_string(),
            "number" => d.as_f64().is_some_and(|n| s.min.is_none_or(|m| n >= m) && s.max.is_none_or(|m| n <= m)),
            "bool" => d.is_boolean(),
            "select" => scalar_text(d).is_some_and(|t| values.contains(&t)),
            _ => false,
        };
        if !ok {
            let why = match s.kind.as_str() {
                "secret" => "secret 类型不能有默认值（会写进插件文件里）".to_string(),
                "models" => "models 类型不能有默认值".to_string(),
                "select" => "默认值要是 options 里的一项".to_string(),
                "number" => "默认值要是 min～max 之间的数字".to_string(),
                "bool" => "默认值要是 true 或 false".to_string(),
                _ => "默认值要是文字".to_string(),
            };
            c.err(format!("{p}.default"), why);
        }
    }
}

fn check_values(m: &Manifest, c: &mut Checker) {
    if !valid_id(&m.id) {
        c.err("id", "id 只能用小写字母、数字和 -，以字母或数字开头，2～40 个字符");
    } else if RESERVED_IDS.contains(&m.id.as_str()) {
        c.err("id", format!("id「{}」是面板保留的，请换一个", m.id));
    }
    check_text(c, "name", "name ", &m.name, 40);
    check_text(c, "version", "version ", &m.version, 20);
    if !PLUGIN_KINDS.contains(&m.kind.as_str()) {
        c.err("kind", "kind 只能是 image、chat、speech 或 other");
    }
    if !matches!(m.gpu.as_str(), "required" | "optional" | "none") {
        c.err("gpu", "gpu 只能是 required、optional 或 none");
    }
    check_vram(c, "vram_gb", m.vram_gb);
    if let Some(ph) = &m.placeholder {
        check_text(c, "placeholder", "placeholder ", ph, 300);
    }

    let mut ids = HashSet::new();
    for (i, v) in m.variants.iter().enumerate() {
        let p = format!("variants[{i}]");
        if !valid_short(&v.id) {
            c.err(format!("{p}.id"), "变体 id 只能用小写字母、数字、- 和 _，以字母或数字开头，最多 32 个字符");
        } else if !ids.insert(v.id.clone()) {
            c.err(format!("{p}.id"), format!("变体 id「{}」重复了", v.id));
        }
        if let Some(n) = &v.name {
            check_text(c, &format!("{p}.name"), "name ", n, 40);
        }
        check_vram(c, &format!("{p}.vram_gb"), v.vram_gb);
        if let Some(w) = &v.when {
            if let Some(re) = &w.gpu {
                if let Err(e) = regex::Regex::new(re) {
                    c.err(format!("{p}.when.gpu"), format!("正则表达式写错了：{e}"));
                }
            }
            for (key, val) in [("min_vram_gb", w.min_vram_gb), ("max_vram_gb", w.max_vram_gb)] {
                if let Some(x) = val {
                    check_vram(c, &format!("{p}.when.{key}"), x);
                }
            }
            if let (Some(lo), Some(hi)) = (w.min_vram_gb, w.max_vram_gb) {
                if lo > hi {
                    c.err(format!("{p}.when.min_vram_gb"), "min_vram_gb 不能大于 max_vram_gb");
                }
            }
        }
        check_env(c, &format!("{p}.env"), &v.env);
        check_downloads(c, &format!("{p}.downloads"), &v.downloads);
    }

    let mut seen = HashSet::new();
    for (i, t) in m.tokens.iter().enumerate() {
        if !TOKEN_NAMES.contains(&t.as_str()) {
            c.err(format!("tokens[{i}]"), format!("不认识的令牌「{t}」（可用：{}）", TOKEN_NAMES.join("、")));
        } else if !seen.insert(t.clone()) {
            c.err(format!("tokens[{i}]"), format!("令牌「{t}」重复了"));
        }
    }

    check_downloads(c, "downloads", &m.downloads);

    let mut ids = HashSet::new();
    for (i, s) in m.settings.iter().enumerate() {
        let p = format!("settings[{i}]");
        if !ids.insert(s.id.clone()) {
            c.err(format!("{p}.id"), format!("设置 id「{}」重复了", s.id));
        }
        check_setting(c, &p, s);
    }

    let mc = &m.machine;
    for (key, cmd) in [("setup", &mc.setup), ("start", &mc.start), ("background", &mc.background)] {
        if cmd.as_deref().is_some_and(|x| x.trim().is_empty()) {
            c.err(format!("machine.{key}"), format!("{key} 不能为空（不需要就删掉这一行）"));
        }
    }
    if let Some(h) = &mc.health {
        if !h.starts_with('/') || h.chars().any(|ch| ch.is_whitespace() || ch.is_control()) {
            c.err("machine.health", "health 要是以 / 开头的路径");
        }
    }
    if mc.ready_timeout.is_some_and(|t| !(10..=86_400).contains(&t)) {
        c.err("machine.ready_timeout", "ready_timeout 要在 10～86400 秒之间");
    }
    if mc.stop_timeout.is_some_and(|t| !(1..=600).contains(&t)) {
        c.err("machine.stop_timeout", "stop_timeout 要在 1～600 秒之间");
    }
    check_env(c, "machine.env", &mc.env);

    let mut names = HashSet::new();
    for (i, s) in m.syncs.iter().enumerate() {
        let p = format!("syncs[{i}]");
        if !valid_short(&s.name) {
            c.err(format!("{p}.name"), "同步名只能用小写字母、数字、- 和 _，以字母或数字开头，最多 32 个字符");
        } else if !names.insert(s.name.clone()) {
            c.err(format!("{p}.name"), format!("同步名「{}」重复了", s.name));
        }
        check_machine_path(c, &format!("{p}.path"), &s.path);
        if !matches!(s.mode.as_str(), "shared" | "uploads" | "outputs") {
            c.err(format!("{p}.mode"), "mode 只能是 shared、uploads 或 outputs");
        }
        if s.restore.as_deref().is_some_and(|r| r != "setup" && r != "start") {
            c.err(format!("{p}.restore"), "restore 只能是 setup 或 start");
        }
        if s.max_file_mb.is_some_and(|mb| !(1..=1024).contains(&mb)) {
            c.err(format!("{p}.max_file_mb"), "max_file_mb 要在 1～1024 之间");
        }
        if !s.kinds.is_empty() && s.mode != "uploads" {
            c.err(format!("{p}.kinds"), "kinds 只用于 uploads 同步");
        }
        for (j, k) in s.kinds.iter().enumerate() {
            if !crate::library::KINDS.contains(&k.as_str()) {
                c.err(format!("{p}.kinds[{j}]"), format!("kinds 只能是 {}", crate::library::KINDS.join("、")));
            }
        }
        for (j, x) in s.exclude.iter().enumerate() {
            if x.trim().is_empty() {
                c.err(format!("{p}.exclude[{j}]"), "排除规则不能为空");
            }
        }
    }

    check_api(c, m);

    if let Some(w) = &m.web_ui {
        if mc.start.is_none() {
            c.err("web_ui", "有 web_ui 就要有 machine.start（页面由服务提供）");
        }
        if let Some(t) = &w.title {
            check_text(c, "web_ui.title", "title ", t, 40);
        }
        if w.path.as_deref().is_some_and(|p| !p.starts_with('/')) {
            c.err("web_ui.path", "path 要以 / 开头");
        }
        for (j, s) in w.mirror_skip.iter().flatten().enumerate() {
            if !s.starts_with('/') {
                c.err(format!("web_ui.mirror_skip[{j}]"), "要以 / 开头");
            }
        }
    }
}

// ---------- where a YAML path is in the text (approximate) ----------

#[derive(Clone, Copy)]
struct Line<'a> {
    no: usize,
    indent: usize,
    text: &'a str,
}

fn yaml_lines(text: &str) -> Vec<Line<'_>> {
    text.lines()
        .enumerate()
        .filter_map(|(i, raw)| {
            let trimmed = raw.trim_start_matches(' ');
            let t = trimmed.trim_end();
            if t.is_empty() || t.starts_with('#') || t == "---" {
                return None;
            }
            Some(Line { no: i + 1, indent: raw.len() - trimmed.len(), text: t })
        })
        .collect()
}

enum Seg {
    Key(String),
    Index(usize),
}

fn path_segs(path: &str) -> Vec<Seg> {
    let mut out = Vec::new();
    for part in path.split('.') {
        let (key, rest) = match part.find('[') {
            Some(i) => (&part[..i], &part[i..]),
            None => (part, ""),
        };
        if !key.is_empty() {
            out.push(Seg::Key(key.to_string()));
        }
        for idx in rest.split('[').filter(|s| !s.is_empty()) {
            if let Ok(n) = idx.trim_end_matches(']').parse() {
                out.push(Seg::Index(n));
            }
        }
    }
    out
}

fn key_of(text: &str) -> Option<&str> {
    let first = text.chars().next()?;
    if first == '"' || first == '\'' {
        let end = text[1..].find(first)? + 1;
        return text[end + 1..].trim_start().starts_with(':').then(|| &text[1..end]);
    }
    let i = text.find(": ").or_else(|| text.strip_suffix(':').map(str::len))?;
    Some(text[..i].trim_end())
}

fn is_item(text: &str) -> bool {
    text == "-" || text.starts_with("- ")
}

/// Line and column of a YAML path like `variants[1].id` in block-style YAML; where the path
/// cannot be followed, the last place found (an approximate line is enough).
fn locate(text: &str, path: &str) -> (usize, usize) {
    let mut scope: Vec<Line> = yaml_lines(text);
    let mut current: Option<Line> = None;
    let mut found = (1, 1);
    for seg in path_segs(path) {
        let Some(base) = scope.iter().map(|l| l.indent).min() else { break };
        match seg {
            Seg::Key(k) => {
                let Some(i) = scope.iter().position(|l| l.indent == base && key_of(l.text) == Some(k.as_str())) else {
                    // a flow mapping (`when: { gpu: T4 }`): the key somewhere on these lines
                    let pat = format!("{k}:");
                    if let Some(l) = current.into_iter().chain(scope.iter().copied()).find(|l| l.text.contains(&pat)) {
                        found = (l.no, l.indent + l.text.find(&pat).unwrap_or(0) + 1);
                    }
                    break;
                };
                let line = scope[i];
                found = (line.no, line.indent + 1);
                current = Some(line);
                // a sequence may sit at the key's own indent
                scope = scope[i + 1..]
                    .iter()
                    .take_while(|l| l.indent > line.indent || (l.indent == line.indent && is_item(l.text)))
                    .copied()
                    .collect();
            }
            Seg::Index(n) => {
                let items: Vec<usize> =
                    scope.iter().enumerate().filter(|(_, l)| l.indent == base && is_item(l.text)).map(|(i, _)| i).collect();
                let Some(&i) = items.get(n) else { break };
                let line = scope[i];
                found = (line.no, line.indent + 1);
                current = Some(line);
                let after = line.text[1..].trim_start();
                let mut next = Vec::new();
                if !after.is_empty() {
                    next.push(Line { no: line.no, indent: line.indent + (line.text.len() - after.len()), text: after });
                }
                next.extend(scope[i + 1..].iter().take_while(|l| l.indent > line.indent).copied());
                scope = next;
            }
        }
    }
    found
}

/// Parse and check a `plugin.yaml`. The description comes back when it could be read, even
/// with problems in its values; `expect_id` is the id it must have.
pub fn check_manifest(text: &str, expect_id: Option<&str>) -> (Option<Manifest>, Vec<Problem>) {
    let mut m: Manifest = match serde_yaml::from_str(text) {
        Ok(m) => m,
        Err(e) => return (None, vec![parse_problem(&e)]),
    };
    // `api: {}` is stage 1's placeholder: it means no api
    if m.api.as_ref().is_some_and(|a| {
        a.kind.is_empty()
            && a.path.is_none()
            && a.caps.is_none()
            && a.model_setting.is_none()
            && a.expose.is_none()
            && a.vision.is_none()
            && a.image_max_px.is_none()
    }) {
        m.api = None;
    }
    let mut c = Checker::default();
    check_values(&m, &mut c);
    if let Some(id) = expect_id {
        if m.id != id {
            c.err("id", format!("id 要是「{id}」：装好的插件不能改 id"));
        }
    }
    // the page is read a second time with its types: its parse errors keep their path and line
    let mut page_error = None;
    if m.page.is_some() {
        match page::parse(text) {
            Ok(spec) => {
                if let Some(p) = &spec {
                    for (path, message) in page::check(p, &m) {
                        c.err(path, message);
                    }
                }
                m.spec = spec;
            }
            Err(e) => page_error = Some(parse_problem(&e)),
        }
    }
    let mut problems: Vec<Problem> = c
        .out
        .into_iter()
        .map(|(path, message)| {
            let (line, column) = locate(text, &path);
            Problem { file: MANIFEST.into(), line, column, path, message }
        })
        .collect();
    problems.extend(page_error);
    (Some(m), problems)
}

/// The page's build file is in the package and at most 512 KB. Checked
/// where the files are known: install, startup, saving plugin.yaml.
fn build_problem(text: &str, build: &str, files: &[(String, u64)]) -> Option<Problem> {
    if check_rel_path(build).is_err() || !build.ends_with(".js") {
        return None; // the page checks report the name itself
    }
    let message = match files.iter().find(|f| f.0 == build) {
        None => format!("找不到 page.build 写的「{build}」：先在插件里建好这个文件"),
        Some(f) if f.1 > page::MAX_BUILD => {
            format!("「{build}」太大：{} KB（最多 {} KB）", f.1.div_ceil(1024), page::MAX_BUILD / 1024)
        }
        Some(_) => return None,
    };
    let (line, column) = locate(text, "page.build");
    Some(Problem { file: MANIFEST.into(), line, column, path: "page.build".into(), message })
}

// ---------- installed plugins ----------

/// An installed plugin as read from its folder.
pub struct Installed {
    pub id: String,
    pub dir: PathBuf,
    /// None when `plugin.yaml` could not be read.
    pub manifest: Option<Manifest>,
    pub problems: Vec<Problem>,
    /// sha256 of the package: every file's path and contents.
    pub sig: String,
    /// The same without what machines do not use (`page:` and `api:`, the build file, README.md):
    /// deployments compare this one, so an edit of the page or of the description does not ask for
    /// a redeploy.
    pub machine_sig: String,
    /// The machine signature as panels computed it while README.md still counted: a deployment
    /// they recorded carries that one, and is compared with this.
    pub machine_sig_before: String,
}

impl Installed {
    pub fn name(&self) -> String {
        self.manifest.as_ref().map(|m| m.name.clone()).unwrap_or_else(|| self.id.clone())
    }

    pub fn version(&self) -> String {
        self.manifest.as_ref().map(|m| m.version.clone()).unwrap_or_default()
    }

    /// The description, when the files have no problems.
    pub fn valid(&self) -> Option<&Manifest> {
        self.manifest.as_ref().filter(|_| self.problems.is_empty())
    }
}

pub fn plugins_root(data_dir: &Path) -> PathBuf {
    data_dir.join("plugins")
}

/// Files of a `shared` sync.
pub fn shared_dir(data_dir: &Path, plugin: &str, sync: &str) -> PathBuf {
    data_dir.join("plugin-data").join(plugin).join(sync)
}

fn walk_files(base: &Path, dir: &Path, out: &mut Vec<(String, u64)>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        // not followed: links are not part of a package
        let Ok(meta) = e.metadata() else { continue };
        let path = e.path();
        if meta.is_dir() {
            walk_files(base, &path, out);
        } else if meta.is_file() {
            if let Ok(rel) = path.strip_prefix(base) {
                let rel: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
                out.push((rel.join("/"), meta.len()));
            }
        }
    }
}

/// The files of a plugin folder: path relative to it and size, sorted by path.
fn plugin_files(dir: &Path) -> Vec<(String, u64)> {
    let mut out = Vec::new();
    walk_files(dir, dir, &mut out);
    out.sort();
    out
}

/// One file in a package signature: its path, a NUL, its length (u64, big endian), its bytes.
/// Never change this: config.json keeps the signatures of installed built-in packages (`builtin_sig`).
fn add_file(h: &mut Sha256, rel: &str, data: &[u8]) {
    h.update(rel.as_bytes());
    h.update([0u8]);
    h.update((data.len() as u64).to_be_bytes());
    h.update(data);
}

fn hex_digest(h: Sha256) -> String {
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn signature(dir: &Path, files: &[(String, u64)]) -> String {
    let mut h = Sha256::new();
    for (rel, _) in files {
        add_file(&mut h, rel, &std::fs::read(dir.join(rel)).unwrap_or_default());
    }
    hex_digest(h)
}

/// The package signature of a plugin folder (what `Installed::sig` holds).
pub fn package_signature(dir: &Path) -> String {
    signature(dir, &plugin_files(dir))
}

/// The plugin's description for people, at the root of the package: no machine uses it.
const README: &str = "README.md";

/// The signatures of a package's files (path and contents, in the package's order): the package
/// signature, the machine signature, and the machine signature as panels computed it while
/// README.md still counted. The machine signature leaves out what machines do not use: the page's
/// build file, README.md, and of plugin.yaml everything but its values without `page:` and `api:`
/// (comments and layout do not count).
fn sign<'a>(files: impl Iterator<Item = (&'a str, Vec<u8>)>, build: Option<&str>) -> (String, String, String) {
    let mut all = Sha256::new();
    let mut machine = Sha256::new();
    let mut before = Sha256::new();
    for (rel, data) in files {
        add_file(&mut all, rel, &data);
        if rel == MANIFEST {
            let part = machine_manifest(&data);
            add_file(&mut machine, rel, &part);
            add_file(&mut before, rel, &part);
        } else if build != Some(rel) {
            add_file(&mut before, rel, &data);
            if !rel.eq_ignore_ascii_case(README) {
                add_file(&mut machine, rel, &data);
            }
        }
    }
    (hex_digest(all), hex_digest(machine), hex_digest(before))
}

/// The signatures (`sign`) of a plugin folder's files.
fn signatures_of(dir: &Path, files: &[(String, u64)], build: Option<&str>) -> (String, String, String) {
    sign(files.iter().map(|(rel, _)| (rel.as_str(), std::fs::read(dir.join(rel)).unwrap_or_default())), build)
}

/// plugin.yaml as far as machines are concerned: its values without `page:` and `api:`, as JSON. A file
/// that does not read counts as it is.
fn machine_manifest(raw: &[u8]) -> Vec<u8> {
    let parsed = std::str::from_utf8(raw).ok().and_then(|t| serde_yaml::from_str::<Value>(t).ok());
    match parsed {
        Some(Value::Object(mut o)) => {
            o.remove("page");
            o.remove("api");
            serde_json::to_vec(&o).unwrap_or_else(|_| raw.to_vec())
        }
        _ => raw.to_vec(),
    }
}

fn load_dir(dir: &Path, id: &str) -> Installed {
    let files = plugin_files(dir);
    let mut problems = Vec::new();
    if files.len() > MAX_FILES {
        problems.push(Problem::whole(format!("文件太多：{} 个（上限 {MAX_FILES} 个）", files.len())));
    }
    let total: u64 = files.iter().map(|f| f.1).sum();
    if total > MAX_TOTAL {
        problems.push(Problem::whole(format!("文件太大：共 {} MB（上限 {} MB）", total >> 20, MAX_TOTAL >> 20)));
    }
    for (rel, _) in &files {
        if let Err(e) = check_rel_path(rel) {
            problems.push(Problem::whole(e));
        }
    }
    let text = std::fs::read_to_string(dir.join(MANIFEST)).ok();
    let (manifest, mut found) = match &text {
        Some(t) => check_manifest(t, Some(id)),
        None => (None, vec![Problem::whole("缺少 plugin.yaml，或它不是 UTF-8 文本".into())]),
    };
    problems.append(&mut found);
    let build = manifest.as_ref().and_then(|m| m.spec.as_ref()).and_then(page::build_file);
    if let (Some(t), Some(b)) = (text.as_deref(), build) {
        problems.extend(build_problem(t, b, &files));
    }
    let (sig, machine_sig, machine_sig_before) = signatures_of(dir, &files, build);
    Installed { id: id.to_string(), dir: dir.to_path_buf(), manifest, problems, sig, machine_sig, machine_sig_before }
}

/// Read every installed plugin (at startup); leftovers of an interrupted install go.
pub fn load_all(app: &AppState) {
    let root = plugins_root(&app.data_dir);
    let _ = std::fs::create_dir_all(&root);
    let mut found = BTreeMap::new();
    if let Ok(entries) = std::fs::read_dir(&root) {
        for e in entries.flatten() {
            if !e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                continue;
            }
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with(".tmp-") || name.starts_with(".old-") {
                let _ = std::fs::remove_dir_all(e.path());
                continue;
            }
            if !valid_id(&name) {
                continue;
            }
            let inst = load_dir(&e.path(), &name);
            if !inst.problems.is_empty() {
                app.log("warn", format!("插件「{name}」的文件有错误，修好前不能部署：{}", problems_error(&inst.problems)));
            }
            found.insert(name, Arc::new(inst));
        }
    }
    *app.plugins.lock().unwrap() = found;
}

/// Read one plugin again after its files changed (or forget it when its folder is gone).
pub fn reload(app: &AppState, id: &str) {
    let dir = plugins_root(&app.data_dir).join(id);
    let loaded = dir.is_dir().then(|| Arc::new(load_dir(&dir, id)));
    {
        let mut map = app.plugins.lock().unwrap();
        match loaded {
            Some(i) => {
                map.insert(id.to_string(), i);
            }
            None => {
                map.remove(id);
            }
        }
    }
    // the lock is released: deployed instances show `changed` against the new files
    crate::agent::push_plugin_instances(app, id);
}

pub fn get(app: &AppState, id: &str) -> Option<Arc<Installed>> {
    app.plugins.lock().unwrap().get(id).cloned()
}

pub fn all(app: &AppState) -> Vec<Arc<Installed>> {
    app.plugins.lock().unwrap().values().cloned().collect()
}

/// What a deployment's package is compared with: the whole package, its machine part, and the
/// machine part as panels signed it while README.md still counted.
pub struct Sigs {
    pub package: String,
    pub machine: String,
    pub machine_before: String,
}

/// The signatures of every installed plugin.
pub fn signatures(app: &AppState) -> HashMap<String, Sigs> {
    app.plugins
        .lock()
        .unwrap()
        .iter()
        .map(|(id, i)| {
            let sigs = Sigs { package: i.sig.clone(), machine: i.machine_sig.clone(), machine_before: i.machine_sig_before.clone() };
            (id.clone(), sigs)
        })
        .collect()
}

/// The plugins that can be deployed: valid and enabled.
pub fn deployable(app: &AppState) -> Vec<Arc<Installed>> {
    let cfgs = app.plugin_configs();
    all(app)
        .into_iter()
        .filter(|i| i.valid().is_some() && cfgs.get(&i.id).map(|c| c.enabled).unwrap_or(true))
        .collect()
}

/// Tell open pages that plugins, their settings or the tokens changed.
pub fn push(app: &AppState) {
    let _ = app.events.send(("plugins".into(), "{}".into()));
}

// ---------- install, export ----------

/// Copy the package files of `src` into a new folder `dst`.
fn copy_dir(src: &Path, dst: &Path) -> Result<(), String> {
    for (rel, _) in plugin_files(src) {
        check_rel_path(&rel)?;
        let to = dst.join(&rel);
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::copy(src.join(&rel), &to).map_err(|e| format!("复制 {rel} 失败：{e}"))?;
    }
    Ok(())
}

/// Put the folder `tmp` (inside the plugins folder) in place as plugin `id`: the old folder is
/// renamed aside, the new one renamed in, the old one deleted.
fn swap_in(root: &Path, id: &str, tmp: &Path) -> Result<(), String> {
    let target = root.join(id);
    let old = root.join(format!(".old-{id}-{}", auth::random_token(8)));
    let had = target.exists();
    if had {
        if let Err(e) = std::fs::rename(&target, &old) {
            let _ = std::fs::remove_dir_all(tmp);
            return Err(format!("替换旧版本失败：{e}"));
        }
    }
    if let Err(e) = std::fs::rename(tmp, &target) {
        if had {
            let _ = std::fs::rename(&old, &target);
        }
        let _ = std::fs::remove_dir_all(tmp);
        return Err(format!("安装失败：{e}"));
    }
    if had {
        let _ = std::fs::remove_dir_all(&old);
    }
    Ok(())
}

fn temp_dir(data_dir: &Path) -> Result<PathBuf, String> {
    let root = plugins_root(data_dir);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let tmp = root.join(format!(".tmp-{}", auth::random_token(10)));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    Ok(tmp)
}

/// Unpack a plugin zip into `dst`: `plugin.yaml` at the root, or in the zip's only top-level
/// folder (GitHub archives).
fn unpack_zip(bytes: &[u8], dst: &Path) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| format!("不是有效的 zip 文件：{e}"))?;
    let mut entries: Vec<(usize, String)> = Vec::new();
    for i in 0..zip.len() {
        let f = zip.by_index(i).map_err(|e| format!("读取 zip 失败：{e}"))?;
        let name = f.name().to_string();
        if f.is_dir() || name.starts_with("__MACOSX/") || name.rsplit('/').next() == Some(".DS_Store") {
            continue;
        }
        if f.unix_mode().is_some_and(|m| (m & 0o170000) == 0o120000) {
            return Err(format!("压缩包里不能有链接：{name}"));
        }
        entries.push((i, name));
    }
    if entries.len() > MAX_FILES {
        return Err(format!("文件太多：{} 个（上限 {MAX_FILES} 个）", entries.len()));
    }
    let prefix = if entries.iter().any(|e| e.1 == MANIFEST) {
        String::new()
    } else {
        let tops: HashSet<&str> = entries.iter().map(|e| e.1.split('/').next().unwrap_or("")).collect();
        let top = match tops.into_iter().collect::<Vec<_>>().as_slice() {
            [top] => top.to_string(),
            _ => String::new(),
        };
        let manifest = format!("{top}/{MANIFEST}");
        if top.is_empty() || !entries.iter().any(|e| e.1 == manifest) {
            return Err("压缩包里没有 plugin.yaml（要放在根目录，或唯一的顶层文件夹里）".into());
        }
        format!("{top}/")
    };
    let mut total = 0u64;
    for (i, name) in entries {
        let rel = name.strip_prefix(&prefix).unwrap_or(&name).to_string();
        check_rel_path(&rel)?;
        let mut f = zip.by_index(i).map_err(|e| format!("读取 zip 失败：{e}"))?;
        if total + f.size() > MAX_TOTAL {
            return Err(format!("解压后太大（上限 {} MB）", MAX_TOTAL >> 20));
        }
        let target = dst.join(&rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = std::fs::File::create(&target).map_err(|e| format!("写入 {rel} 失败：{e}"))?;
        let mut limited = (&mut f).take(MAX_TOTAL - total + 1);
        let n = std::io::copy(&mut limited, &mut out).map_err(|e| format!("解压 {rel} 失败：{e}"))?;
        total += n;
        if total > MAX_TOTAL {
            return Err(format!("解压后太大（上限 {} MB）", MAX_TOTAL >> 20));
        }
    }
    Ok(())
}

pub enum InstallError {
    /// The package is not a valid plugin.
    Invalid { error: String, problems: Vec<Problem> },
    /// A plugin with this id is installed; repeat with overwrite.
    Exists { id: String, installed_version: String, new_version: String },
    Other(String),
}

pub struct Installation {
    pub id: String,
    pub name: String,
    pub version: String,
    pub replaced: bool,
}

/// Install a plugin from a zip. Machines running an older version keep running it.
pub fn install_zip(app: &AppState, bytes: &[u8], overwrite: bool) -> Result<Installation, InstallError> {
    let tmp = temp_dir(&app.data_dir).map_err(InstallError::Other)?;
    let result = install_unpacked(app, bytes, &tmp, overwrite);
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&tmp);
    }
    result
}

fn install_unpacked(app: &AppState, bytes: &[u8], tmp: &Path, overwrite: bool) -> Result<Installation, InstallError> {
    unpack_zip(bytes, tmp).map_err(|e| InstallError::Invalid { error: e, problems: Vec::new() })?;
    let text = std::fs::read_to_string(tmp.join(MANIFEST))
        .map_err(|_| InstallError::Invalid { error: "plugin.yaml 不是 UTF-8 文本".into(), problems: Vec::new() })?;
    let (manifest, problems) = check_manifest(&text, None);
    let manifest = match manifest {
        Some(m) if problems.is_empty() => m,
        _ => return Err(InstallError::Invalid { error: problems_error(&problems), problems }),
    };
    let checked = load_dir(tmp, &manifest.id);
    if !checked.problems.is_empty() {
        let problems = checked.problems;
        return Err(InstallError::Invalid { error: problems_error(&problems), problems });
    }
    let existing = get(app, &manifest.id);
    let root = plugins_root(&app.data_dir);
    let replaced = root.join(&manifest.id).exists();
    if replaced && !overwrite {
        return Err(InstallError::Exists {
            id: manifest.id.clone(),
            installed_version: existing.map(|i| i.version()).unwrap_or_default(),
            new_version: manifest.version.clone(),
        });
    }
    swap_in(&root, &manifest.id, tmp).map_err(InstallError::Other)?;
    // a package from the user is never "an unedited built-in"
    if app.plugin_configs().get(&manifest.id).is_some_and(|c| c.builtin_sig.is_some()) {
        let _ = app.update_config(|c| {
            if let Some(p) = c.plugins.get_mut(&manifest.id) {
                p.builtin_sig = None;
            }
            Ok(())
        });
    }
    undismiss(app, &manifest.id);
    reload(app, &manifest.id);
    Ok(Installation { id: manifest.id, name: manifest.name, version: manifest.version, replaced })
}

/// The user installed it on purpose: a built-in plugin of this id is no longer dismissed.
fn undismiss(app: &AppState, id: &str) {
    if app.plugins_dismissed().iter().any(|d| d == id) {
        let _ = app.update_config(|c| {
            c.plugins_dismissed.retain(|d| d != id);
            Ok(())
        });
    }
}

/// Download a plugin zip (https only, at most 50 MB, 60 s).
pub async fn fetch_zip(url: &str) -> Result<Vec<u8>, String> {
    let u = reqwest::Url::parse(url.trim()).map_err(|_| "链接格式不对".to_string())?;
    if u.scheme() != "https" {
        return Err("只支持 https 链接".into());
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                attempt.error("重定向次数太多")
            } else if attempt.url().scheme() != "https" {
                attempt.error("重定向到了不是 https 的地址")
            } else {
                attempt.follow()
            }
        }))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = client
        .get(u)
        .header("User-Agent", "colab-grabber")
        .send()
        .await
        .map_err(|e| format!("下载失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载失败：HTTP {}", resp.status()));
    }
    if resp.content_length().is_some_and(|n| n > MAX_TOTAL) {
        return Err(format!("文件太大（上限 {} MB）", MAX_TOTAL >> 20));
    }
    let mut out = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("下载失败：{e}"))? {
        out.extend_from_slice(&chunk);
        if out.len() as u64 > MAX_TOTAL {
            return Err(format!("文件太大（上限 {} MB）", MAX_TOTAL >> 20));
        }
    }
    Ok(out)
}

/// A zip of the plugin's files with a top-level `<id>/` folder, and its file name.
pub fn export_zip(app: &AppState, id: &str) -> Result<(Vec<u8>, String), String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::<u8>::new()));
    for (rel, _) in plugin_files(&inst.dir) {
        let data = std::fs::read(inst.dir.join(&rel)).map_err(|e| format!("读取 {rel} 失败：{e}"))?;
        let options =
            zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        w.start_file(format!("{id}/{rel}"), options).map_err(|e| e.to_string())?;
        w.write_all(&data).map_err(|e| e.to_string())?;
    }
    let cursor = w.finish().map_err(|e| e.to_string())?;
    let version: String =
        inst.version().chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' }).collect();
    let name = if version.is_empty() { format!("{id}.zip") } else { format!("{id}-{version}.zip") };
    Ok((cursor.into_inner(), name))
}

/// The plugin's current files as a .tgz for the machine agent, and their signature.
pub fn package(app: &AppState, id: &str) -> Result<(Vec<u8>, String), String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    let gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    let mut builder = tar::Builder::new(gz);
    for (rel, _) in plugin_files(&inst.dir) {
        let path = inst.dir.join(&rel);
        let data = std::fs::read(&path).map_err(|e| format!("读取 {rel} 失败：{e}"))?;
        let mtime = std::fs::metadata(&path)
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let mut header = tar::Header::new_gnu();
        header.set_size(data.len() as u64);
        // a script with a shebang can be run directly
        header.set_mode(if data.starts_with(b"#!") { 0o755 } else { 0o644 });
        header.set_mtime(mtime);
        header.set_cksum();
        builder.append_data(&mut header, &rel, data.as_slice()).map_err(|e| e.to_string())?;
    }
    let gz = builder.into_inner().map_err(|e| e.to_string())?;
    let bytes = gz.finish().map_err(|e| e.to_string())?;
    Ok((bytes, inst.sig.clone()))
}

// ---------- built-in plugins ----------

pub struct Builtin {
    pub id: String,
    pub name: String,
    pub version: String,
    pub dir: PathBuf,
    /// Its package signature.
    pub sig: String,
}

fn builtin_root() -> PathBuf {
    PathBuf::from(std::env::var("BUILTIN_PLUGINS_DIR").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "plugins".into()))
}

/// The plugins shipped with the panel (the valid ones), and the problems of the others.
static BUILTINS: LazyLock<(Vec<Builtin>, Vec<String>)> = LazyLock::new(|| {
    let (mut ok, mut bad) = (Vec::new(), Vec::new());
    let Ok(entries) = std::fs::read_dir(builtin_root()) else { return (ok, bad) };
    let mut dirs: Vec<PathBuf> =
        entries.flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).map(|e| e.path()).collect();
    dirs.sort();
    for dir in dirs {
        let folder = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let inst = load_dir(&dir, &folder);
        match inst.valid() {
            Some(m) => ok.push(Builtin {
                id: m.id.clone(),
                name: m.name.clone(),
                version: m.version.clone(),
                dir,
                sig: inst.sig.clone(),
            }),
            None => bad.push(format!("内置插件 {folder} 的文件有错误，没有安装：{}", problems_error(&inst.problems))),
        }
    }
    (ok, bad)
});

pub fn builtins() -> &'static [Builtin] {
    &BUILTINS.0
}

/// At startup: every built-in plugin that is not installed and not dismissed is installed.
/// An installed one is never overwritten, the user may have edited it.
pub fn install_builtins(data_dir: &Path, cfg: &mut AppConfig, log: &mut Vec<(&'static str, String)>) {
    for msg in &BUILTINS.1 {
        log.push(("error", msg.clone()));
    }
    let root = plugins_root(data_dir);
    let mut recorded = false;
    for b in builtins() {
        if cfg.plugins_dismissed.contains(&b.id) || root.join(&b.id).exists() {
            continue;
        }
        match replace_with_builtin(data_dir, b) {
            Ok(()) => {
                record_builtin_sig(cfg, &b.id, &b.sig);
                recorded = true;
                log.push(("info", format!("已安装内置插件「{}」{}", b.name, b.version)));
            }
            Err(e) => log.push(("error", format!("安装内置插件「{}」失败：{e}", b.name))),
        }
    }
    if recorded {
        persist_config(data_dir, cfg, log);
    }
}

/// Remember which built-in package an installed plugin came from, so a later start can tell
/// that the copy was never edited.
pub fn record_builtin_sig(cfg: &mut AppConfig, id: &str, sig: &str) {
    cfg.plugins.entry(id.to_string()).or_default().builtin_sig = Some(sig.to_string());
}

/// Save the config at startup (no AppState yet). A config.json that exists but does not parse
/// was replaced by the default when loading; it is not overwritten here.
pub fn persist_config(data_dir: &Path, cfg: &AppConfig, log: &mut Vec<(&'static str, String)>) {
    let path = data_dir.join("config.json");
    if let Ok(text) = std::fs::read_to_string(&path) {
        if serde_json::from_str::<Value>(&text).is_err() {
            log.push(("warn", "config.json 读不出来，没有记录内置插件的版本".to_string()));
            return;
        }
    }
    if let Err(e) = crate::config::save(data_dir, cfg) {
        log.push(("error", format!("保存 config.json 失败（内置插件的版本没有记下来）：{e}")));
    }
}

/// Put a built-in plugin's files in place: installed, or replacing the installed ones.
pub fn replace_with_builtin(data_dir: &Path, b: &Builtin) -> Result<(), String> {
    let tmp = temp_dir(data_dir)?;
    if let Err(e) = copy_dir(&b.dir, &tmp) {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err(e);
    }
    swap_in(&plugins_root(data_dir), &b.id, &tmp)
}

/// Whether an installed built-in plugin is replaced by the bundled one: it differs from the
/// bundled package and was never edited, i.e. it still is the package the panel installed.
fn should_update(installed_sig: &str, recorded: Option<&str>, bundled_sig: &str) -> bool {
    installed_sig != bundled_sig && recorded == Some(installed_sig)
}

/// At every start: an installed built-in plugin that was never edited is replaced
/// by the built-in version this panel ships. An edited one is left alone; its page offers the
/// update. Edits change the package signature, so "unedited" means the signature still equals
/// the one recorded when the panel installed it (`builtin_sig`).
pub fn update_unedited_builtins(data_dir: &Path, cfg: &mut AppConfig, log: &mut Vec<(&'static str, String)>) {
    use std::panic::{catch_unwind, AssertUnwindSafe};
    let mut recorded_any = false;
    for b in builtins() {
        let dir = plugins_root(data_dir).join(&b.id);
        if !dir.is_dir() {
            continue; // not installed (deleted): installing it gets the new version
        }
        let sig = package_signature(&dir);
        let recorded = cfg.plugins.get(&b.id).and_then(|p| p.builtin_sig.clone());
        if sig == b.sig {
            // the same as the bundled one: unedited, so later versions may replace it
            if recorded.as_deref() != Some(sig.as_str()) {
                record_builtin_sig(cfg, &b.id, &sig);
                recorded_any = true;
            }
            continue;
        }
        if !should_update(&sig, recorded.as_deref(), &b.sig) {
            log.push((
                "info",
                format!("插件「{}」改过，没有自动更新到内置版本 {}：要用新的页面，请在「插件」页更新（会覆盖改动，先「导出」可以留一份）", b.name, b.version),
            ));
            continue;
        }
        match catch_unwind(AssertUnwindSafe(|| replace_with_builtin(data_dir, b))) {
            Ok(Ok(())) => {
                record_builtin_sig(cfg, &b.id, &b.sig);
                recorded_any = true;
                log.push(("info", format!("内置插件「{}」已更新到 {}", b.name, b.version)));
            }
            Ok(Err(e)) => log.push(("error", format!("内置插件「{}」更新到 {} 失败（下次启动再试）：{e}", b.name, b.version))),
            Err(_) => log.push(("error", format!("内置插件「{}」更新到 {} 时出错（下次启动再试）", b.name, b.version))),
        }
    }
    if recorded_any {
        persist_config(data_dir, cfg, log);
    }
}

/// Install (or update to) the built-in version of a plugin; it is no longer dismissed.
pub fn install_builtin(app: &AppState, id: &str) -> Result<String, String> {
    let b = builtins().iter().find(|b| b.id == id).ok_or("没有这个内置插件")?;
    replace_with_builtin(&app.data_dir, b)?;
    let sig = b.sig.clone();
    app.update_config(|c| {
        record_builtin_sig(c, id, &sig);
        Ok(())
    })?;
    undismiss(app, id);
    reload(app, id);
    Ok(b.version.clone())
}

// ---------- enable, disable, delete ----------

pub fn set_enabled(app: &AppState, id: &str, enabled: bool) -> Result<(), String> {
    get(app, id).ok_or("插件没有安装")?;
    app.update_config(|c| {
        c.plugins.entry(id.to_string()).or_default().enabled = enabled;
        Ok(())
    })
}

/// Delete an installed plugin. Its settings stay in the config (a reinstall finds them); a
/// built-in plugin is dismissed, so startup does not install it again.
pub fn delete_plugin(app: &AppState, id: &str) -> Result<(), String> {
    let root = plugins_root(&app.data_dir);
    let dir = root.join(id);
    if !valid_id(id) || !dir.is_dir() {
        return Err("插件没有安装".into());
    }
    let aside = root.join(format!(".old-{id}-{}", auth::random_token(8)));
    std::fs::rename(&dir, &aside).map_err(|e| format!("删除失败：{e}"))?;
    let _ = std::fs::remove_dir_all(&aside);
    if builtins().iter().any(|b| b.id == id) {
        app.update_config(|c| {
            if !c.plugins_dismissed.iter().any(|d| d == id) {
                c.plugins_dismissed.push(id.to_string());
            }
            Ok(())
        })?;
    }
    reload(app, id);
    Ok(())
}

// ---------- editing in the panel ----------

#[derive(Serialize)]
pub struct FileEntry {
    pub path: String,
    pub size: u64,
    /// Can be edited in the panel: UTF-8 text up to 2 MB.
    pub text: bool,
}

fn is_text(b: &[u8]) -> bool {
    !b.contains(&0) && std::str::from_utf8(b).is_ok()
}

pub fn list_files(app: &AppState, id: &str) -> Result<Vec<FileEntry>, String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    Ok(plugin_files(&inst.dir)
        .into_iter()
        .map(|(path, size)| {
            let text = size <= MAX_TEXT && std::fs::read(inst.dir.join(&path)).map(|b| is_text(&b)).unwrap_or(false);
            FileEntry { path, size, text }
        })
        .collect())
}

pub fn read_file(app: &AppState, id: &str, path: &str) -> Result<String, String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    check_rel_path(path)?;
    let p = inst.dir.join(path);
    let meta = std::fs::symlink_metadata(&p).map_err(|_| "文件不存在".to_string())?;
    if !meta.is_file() {
        return Err("文件不存在".into());
    }
    if meta.len() > MAX_TEXT {
        return Err(format!("文件太大，不能在面板里编辑（上限 {} MB）", MAX_TEXT >> 20));
    }
    let b = std::fs::read(&p).map_err(|e| e.to_string())?;
    if !is_text(&b) {
        return Err("不是文本文件，不能在面板里编辑".into());
    }
    String::from_utf8(b).map_err(|e| e.to_string())
}

pub enum SaveError {
    /// plugin.yaml did not pass the checks: it was not saved.
    Invalid { error: String, problems: Vec<Problem> },
    Other(String),
}

/// Save a text file of a plugin, creating folders as needed. `plugin.yaml` is checked first
/// and not saved when invalid.
pub fn write_file(app: &AppState, id: &str, path: &str, body: &[u8]) -> Result<(), SaveError> {
    let inst = get(app, id).ok_or_else(|| SaveError::Other("插件没有安装".into()))?;
    check_rel_path(path).map_err(SaveError::Other)?;
    if body.len() as u64 > MAX_TEXT {
        return Err(SaveError::Other(format!("文件太大（上限 {} MB）", MAX_TEXT >> 20)));
    }
    let text = std::str::from_utf8(body).map_err(|_| SaveError::Other("只能保存 UTF-8 文本".into()))?;
    if text.contains('\0') {
        return Err(SaveError::Other("文本里不能有 NUL 字符".into()));
    }
    let files = plugin_files(&inst.dir);
    if path == MANIFEST {
        let (m, mut problems) = check_manifest(text, Some(id));
        if problems.is_empty() {
            // the page's build file must be there already
            if let Some(build) = m.as_ref().and_then(|m| m.spec.as_ref()).and_then(page::build_file) {
                problems.extend(build_problem(text, build, &files));
            }
        }
        if !problems.is_empty() {
            return Err(SaveError::Invalid { error: problems_error(&problems), problems });
        }
    } else if body.len() as u64 > page::MAX_BUILD
        && inst.manifest.as_ref().and_then(|m| m.spec.as_ref()).and_then(page::build_file) == Some(path)
    {
        return Err(SaveError::Other(format!("「{path}」是页面的 build 文件，最多 {} KB", page::MAX_BUILD / 1024)));
    }
    let existing = files.iter().find(|f| f.0 == path).map(|f| f.1);
    if existing.is_none() && files.len() >= MAX_FILES {
        return Err(SaveError::Other(format!("文件太多（上限 {MAX_FILES} 个）")));
    }
    let total = files.iter().map(|f| f.1).sum::<u64>() - existing.unwrap_or(0) + body.len() as u64;
    if total > MAX_TOTAL {
        return Err(SaveError::Other(format!("插件文件合计太大（上限 {} MB）", MAX_TOTAL >> 20)));
    }
    let target = inst.dir.join(path);
    if target.is_dir() {
        return Err(SaveError::Other("这个路径是一个文件夹".into()));
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| SaveError::Other(format!("建文件夹失败：{e}")))?;
    }
    let tmp = target.with_file_name(format!(".{}.saving", auth::random_token(8)));
    std::fs::write(&tmp, body).map_err(|e| SaveError::Other(format!("保存失败：{e}")))?;
    if let Err(e) = std::fs::rename(&tmp, &target) {
        let _ = std::fs::remove_file(&tmp);
        return Err(SaveError::Other(format!("保存失败：{e}")));
    }
    reload(app, id);
    Ok(())
}

pub fn delete_file(app: &AppState, id: &str, path: &str) -> Result<(), String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    check_rel_path(path)?;
    if path == MANIFEST {
        return Err("plugin.yaml 不能删除".into());
    }
    let target = inst.dir.join(path);
    if !std::fs::symlink_metadata(&target).map(|m| m.is_file()).unwrap_or(false) {
        return Err("文件不存在".into());
    }
    std::fs::remove_file(&target).map_err(|e| format!("删除失败：{e}"))?;
    // folders left empty go too
    let mut dir = target.parent().map(Path::to_path_buf);
    while let Some(d) = dir {
        if d == inst.dir || std::fs::remove_dir(&d).is_err() {
            break;
        }
        dir = d.parent().map(Path::to_path_buf);
    }
    reload(app, id);
    Ok(())
}

// ---------- settings ----------

fn type_ok(s: &Setting, v: &Value) -> bool {
    match s.kind.as_str() {
        "text" | "textarea" | "secret" => v.is_string(),
        "number" => v.is_number(),
        "bool" => v.is_boolean(),
        "select" => scalar_text(v).is_some(),
        "models" => v.is_array(),
        _ => false,
    }
}

/// The value a setting has: the saved one, else its default.
fn effective_value(s: &Setting, cfg: &PluginConfig) -> Option<Value> {
    cfg.settings
        .get(&s.id)
        .filter(|v| type_ok(s, v))
        .cloned()
        .or_else(|| s.default.clone().filter(|v| type_ok(s, v)))
}

fn is_empty_value(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::String(s)) => s.trim().is_empty(),
        Some(Value::Array(a)) => a.is_empty(),
        _ => false,
    }
}

fn schema(m: &Manifest) -> Vec<Value> {
    m.settings
        .iter()
        .map(|s| {
            let mut o = Map::new();
            o.insert("id".into(), json!(s.id));
            o.insert("type".into(), json!(s.kind));
            o.insert("label".into(), json!(s.label()));
            o.insert("help".into(), json!(s.help.clone().unwrap_or_default()));
            o.insert("required".into(), json!(s.required));
            o.insert("applies".into(), json!(if s.live() { "live" } else { "deploy" }));
            if s.kind != "secret" && s.kind != "models" {
                o.insert("default".into(), s.default.clone().unwrap_or(Value::Null));
            }
            match s.kind.as_str() {
                "text" => {
                    o.insert("pattern".into(), json!(s.pattern));
                    o.insert("pattern_message".into(), json!(s.pattern_message));
                }
                "select" => {
                    let options: Vec<Value> =
                        select_options(s).into_iter().map(|(value, label)| json!({ "value": value, "label": label })).collect();
                    o.insert("options".into(), json!(options));
                }
                "number" => {
                    o.insert("min".into(), json!(s.min));
                    o.insert("max".into(), json!(s.max));
                    o.insert("step".into(), json!(s.step));
                }
                "models" => {
                    let folders: Vec<Value> =
                        s.folder_list().into_iter().map(|(id, path)| json!({ "id": id, "path": path })).collect();
                    o.insert("folders".into(), json!(folders));
                    o.insert("default_folder".into(), json!(s.default_folder()));
                }
                _ => {}
            }
            Value::Object(o)
        })
        .collect()
}

/// The settings as the page shows them: a secret only says whether it is set.
fn settings_view(m: &Manifest, cfg: &PluginConfig) -> Map<String, Value> {
    m.settings
        .iter()
        .map(|s| {
            let v = match s.kind.as_str() {
                "secret" => json!({ "set": cfg.settings.get(&s.id).and_then(Value::as_str).is_some_and(|x| !x.is_empty()) }),
                "models" => cfg.settings.get(&s.id).filter(|v| v.is_array()).cloned().unwrap_or_else(|| json!([])),
                _ => effective_value(s, cfg).unwrap_or(Value::Null),
            };
            (s.id.clone(), v)
        })
        .collect()
}

/// A non-empty value of a `text` setting with a `pattern` must match it; the error is the
/// setting's `pattern_message`.
fn check_setting_pattern(s: &Setting, value: &str) -> Result<(), String> {
    let Some(re) = s.pattern.as_deref().filter(|_| s.kind == "text" && !value.is_empty()) else {
        return Ok(());
    };
    match regex::Regex::new(re) {
        Ok(r) if !r.is_match(value) => {
            Err(s.pattern_message.clone().filter(|t| !t.trim().is_empty()).unwrap_or_else(|| format!("「{}」的格式不对", s.label())))
        }
        _ => Ok(()),
    }
}

/// The current effective values of the settings that need a redeploy to take effect and are
/// not secret: not `live`, not `secret`, not `models`. None when the plugin is not installed or
/// its plugin.yaml does not read.
pub fn settings_now(app: &AppState, id: &str) -> Option<Map<String, Value>> {
    let inst = get(app, id)?;
    let m = inst.manifest.as_ref()?;
    let cfg = app.plugin_config(id);
    let mut out = Map::new();
    for s in m.settings.iter().filter(|s| !s.live() && s.kind != "secret" && s.kind != "models") {
        if let Some(v) = effective_value(s, &cfg) {
            out.insert(s.id.clone(), v);
        }
    }
    Some(out)
}

/// Save setting values from the page, checked against their types. An omitted secret keeps its
/// value, an empty one clears it; null resets a setting to its default. Returns whether a live
/// setting was among them.
pub fn put_settings(app: &AppState, id: &str, values: Map<String, Value>) -> Result<bool, String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    let m = inst.manifest.as_ref().ok_or("plugin.yaml 有错误，先修好它")?;
    let mut live = false;
    app.update_config(|c| {
        let entry = c.plugins.entry(id.to_string()).or_default();
        for (key, v) in values {
            let s = m.settings.iter().find(|s| s.id == key).ok_or_else(|| format!("没有设置项「{key}」"))?;
            let label = s.label();
            let value = match s.kind.as_str() {
                // changed through the models calls
                "models" => continue,
                "secret" => match v {
                    Value::String(x) if x.trim().is_empty() => None,
                    Value::String(x) if x.len() > 4096 => return Err(format!("「{label}」太长")),
                    Value::String(x) => Some(Value::String(x.trim().to_string())),
                    // omitted, or the page's {set} view sent back: kept
                    _ => continue,
                },
                _ if v.is_null() => None,
                "text" | "textarea" => {
                    let x = v.as_str().ok_or_else(|| format!("「{label}」要填文字"))?;
                    let max = if s.kind == "text" { 2000 } else { 100_000 };
                    if x.chars().count() > max {
                        return Err(format!("「{label}」最多 {max} 个字符"));
                    }
                    check_setting_pattern(s, x)?;
                    Some(v.clone())
                }
                "number" => {
                    let n = v.as_f64().ok_or_else(|| format!("「{label}」要填数字"))?;
                    if s.min.is_some_and(|min| n < min) || s.max.is_some_and(|max| n > max) {
                        return Err(format!("「{label}」超出范围"));
                    }
                    Some(v.clone())
                }
                "bool" => Some(Value::Bool(v.as_bool().ok_or_else(|| format!("「{label}」要选是或否"))?)),
                "select" => {
                    let t = scalar_text(&v).ok_or_else(|| format!("「{label}」的值不对"))?;
                    if !select_options(s).iter().any(|o| o.0 == t) {
                        return Err(format!("「{label}」没有「{t}」这个选项"));
                    }
                    Some(Value::String(t))
                }
                _ => return Err(format!("「{label}」的类型不对")),
            };
            match value {
                Some(v) => {
                    entry.settings.insert(key, v);
                }
                None => {
                    entry.settings.remove(&key);
                }
            }
            live |= s.live();
        }
        Ok(())
    })?;
    Ok(live)
}

// ---------- download tokens ----------

pub fn tokens_view(app: &AppState) -> Value {
    let t = app.tokens();
    json!({ "huggingface": !t.huggingface.is_empty(), "civitai": !t.civitai.is_empty() })
}

/// Set the download tokens; an omitted one stays, an empty one is cleared.
pub fn put_tokens(app: &AppState, huggingface: Option<String>, civitai: Option<String>) -> Result<Value, String> {
    let ok = |v: &Option<String>| {
        v.as_deref().map(str::trim).is_none_or(|v| v.len() <= 300 && !v.chars().any(|c| c.is_whitespace() || c.is_control()))
    };
    if !ok(&huggingface) || !ok(&civitai) {
        return Err("令牌格式不对".into());
    }
    app.update_config(move |c| {
        if let Some(v) = huggingface {
            c.tokens.huggingface = v.trim().to_string();
        }
        if let Some(v) = civitai {
            c.tokens.civitai = v.trim().to_string();
        }
        Ok(())
    })?;
    Ok(tokens_view(app))
}

fn host_of(url: &str) -> String {
    reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_ascii_lowercase)).unwrap_or_default()
}

fn is_civitai(host: &str) -> bool {
    host == "civitai.com" || host.ends_with(".civitai.com")
}

/// The Authorization header for a download, when the plugin declares the token of its site.
fn headers_for(url: &str, hf: Option<&str>, civitai: Option<&str>) -> Value {
    let host = host_of(url);
    let token = if host == "huggingface.co" {
        hf
    } else if is_civitai(&host) {
        civitai
    } else {
        None
    };
    match token {
        Some(t) => json!({ "Authorization": format!("Bearer {t}") }),
        None => json!({}),
    }
}

// ---------- extra models (a `models` setting) ----------

fn sanitize_filename(name: &str) -> Result<String, String> {
    let n = name.trim();
    if n.is_empty()
        || n.len() > 200
        || n.starts_with('.')
        || n.contains('/')
        || n.contains('\\')
        || n.contains("..")
        || n.chars().any(char::is_control)
    {
        return Err(format!("文件名无效：{n}"));
    }
    Ok(n.to_string())
}

async fn civitai_get(app: &AppState, token: &str, url: &str) -> Result<Value, String> {
    let mut req = app.http.get(url).timeout(Duration::from_secs(20));
    if !token.is_empty() {
        req = req.bearer_auth(token);
    }
    let r = req.send().await.map_err(|e| format!("连接 Civitai 失败：{e}"))?;
    let status = r.status();
    let text = r.text().await.map_err(|e| format!("读取 Civitai 响应失败：{e}"))?;
    let v: Value = serde_json::from_str(&text).map_err(|_| format!("Civitai 返回了无法识别的内容（HTTP {status}）"))?;
    if !status.is_success() {
        return Err(format!("Civitai 返回 HTTP {status}：{}", v["error"].as_str().unwrap_or("")));
    }
    Ok(v)
}

/// The folder for a Civitai model of this type, when the setting has it.
fn civitai_folder(kind: &str, folders: &[String]) -> Option<String> {
    let f = match kind {
        "Checkpoint" => "checkpoints",
        "TextualInversion" => "embeddings",
        "VAE" => "vae",
        "Controlnet" => "controlnet",
        "Upscaler" => "upscale_models",
        _ => "loras",
    };
    folders.iter().any(|x| x == f).then(|| f.to_string())
}

async fn resolve_civitai(app: &AppState, url: &reqwest::Url, folder: Option<&str>, folders: &[String], default: &str) -> Result<ExtraModel, String> {
    let token = app.tokens().civitai;
    let segs: Vec<&str> = url.path_segments().map(|s| s.filter(|x| !x.is_empty()).collect()).unwrap_or_default();
    let query_version = url.query_pairs().find(|pair| pair.0 == "modelVersionId").map(|pair| pair.1.into_owned());
    let version = match segs.as_slice() {
        ["api", "download", "models", v, ..] => v.to_string(),
        ["models", model_id, ..] => match query_version {
            Some(v) => v,
            None => {
                let m = civitai_get(app, &token, &format!("https://civitai.com/api/v1/models/{model_id}")).await?;
                m["modelVersions"][0]["id"].as_u64().map(|x| x.to_string()).ok_or("这个模型没有可下载的版本")?
            }
        },
        _ => return Err("认不出这个 Civitai 链接：请用模型页面的链接或下载链接".into()),
    };
    if version.is_empty() || !version.chars().all(|c| c.is_ascii_digit()) {
        return Err("认不出这个 Civitai 链接里的版本号".into());
    }
    let v = civitai_get(app, &token, &format!("https://civitai.com/api/v1/model-versions/{version}")).await?;
    let files = v["files"].as_array().cloned().unwrap_or_default();
    let file = files
        .iter()
        .find(|f| f["primary"].as_bool() == Some(true))
        .or_else(|| files.first())
        .ok_or("这个版本没有可下载的文件")?;
    let folder = match folder {
        Some(f) => f.to_string(),
        None => civitai_folder(v["model"]["type"].as_str().unwrap_or(""), folders).unwrap_or_else(|| default.to_string()),
    };
    Ok(ExtraModel {
        url: format!("https://civitai.com/api/download/models/{version}"),
        folder,
        filename: file["name"].as_str().unwrap_or("").to_string(),
        name: format!("{} · {}", v["model"]["name"].as_str().unwrap_or("Civitai 模型"), v["name"].as_str().unwrap_or("")),
        size: (file["sizeKB"].as_f64().unwrap_or(0.0) * 1024.0) as u64,
        base_model: v["baseModel"].as_str().unwrap_or("").to_string(),
        page: format!("https://civitai.com/models/{}?modelVersionId={version}", v["modelId"]),
        trained_words: Some(civitai_triggers(&v)),
        ..ExtraModel::default()
    })
}

fn html_text(html: &str) -> String {
    static TAG: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?is)<[^>]*>").unwrap());
    let spaced = html.replace("<br", "\n<br").replace("</p>", "</p>\n").replace("</li>", "</li>\n");
    TAG.replace_all(&spaced, "")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
}

/// Trigger words of a Civitai model version: its trained words, and the list many authors put
/// in the version notes instead ("can be triggered by:" followed by one trigger per line).
fn civitai_triggers(v: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |w: &str| {
        let w = w.trim().trim_end_matches([',', '，']).trim();
        if !w.is_empty() && w.chars().count() <= 100 && !out.iter().any(|x| x == w) && out.len() < 40 {
            out.push(w.to_string());
        }
    };
    for w in v["trainedWords"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        let lower = w.to_lowercase();
        if !(lower.contains("version notes") || lower.contains("description") || lower.starts_with("see ")) {
            add(w);
        }
    }
    let text = html_text(v["description"].as_str().unwrap_or(""));
    let mut listing = false;
    for line in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let lower = line.to_lowercase();
        if lower.contains("trigger") || line.contains("触发") {
            listing = true;
            if let Some((_, rest)) = line.split_once([':', '：']) {
                rest.split([',', '，']).for_each(&mut add);
            }
            continue;
        }
        if !listing {
            continue;
        }
        if line.chars().count() <= 80 && (line.contains("<|") || !line.contains(' ')) {
            add(line);
        } else {
            listing = false;
        }
    }
    out
}

async fn resolve_hf(app: &AppState, url: &reqwest::Url, folder: &str) -> Result<ExtraModel, String> {
    let segs: Vec<&str> = url.path_segments().map(|s| s.filter(|x| !x.is_empty()).collect()).unwrap_or_default();
    // /<owner>/<repo>/(resolve|blob)/<revision>/<path...>
    if segs.len() < 5 || !(segs[2] == "resolve" || segs[2] == "blob") {
        return Err("HuggingFace 链接要指向具体文件，例如 …/resolve/main/xxx.safetensors".into());
    }
    let link = format!("https://huggingface.co/{}/{}/resolve/{}/{}", segs[0], segs[1], segs[3], segs[4..].join("/"));
    // the size, without following the redirect to the storage link
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let token = app.tokens().huggingface;
    let mut req = client.head(&link);
    if !token.is_empty() {
        req = req.bearer_auth(&token);
    }
    let r = req.send().await.map_err(|e| format!("连接 HuggingFace 失败：{e}"))?;
    if r.status() == 401 || r.status() == 403 {
        return Err("没有权限访问这个文件：可能需要先设置 HuggingFace 令牌".into());
    }
    if r.status() == 404 {
        return Err("HuggingFace 上找不到这个文件".into());
    }
    let size = r
        .headers()
        .get("x-linked-size")
        .or_else(|| r.headers().get("content-length"))
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let filename = segs[segs.len() - 1].to_string();
    Ok(ExtraModel {
        url: link.clone(),
        folder: folder.to_string(),
        name: format!("{}/{} · {}", segs[0], segs[1], filename),
        filename,
        size,
        page: link.replacen("/resolve/", "/blob/", 1),
        ..ExtraModel::default()
    })
}

/// Turn a pasted link into an extra-model entry (name, file name, folder, size, base model,
/// page, Civitai's trigger words). `folder` is the user's choice, if any.
async fn resolve_model(app: &AppState, raw: &str, folder: Option<&str>, folders: &[String], default: &str) -> Result<ExtraModel, String> {
    let url = reqwest::Url::parse(raw.trim()).map_err(|_| "链接格式不对".to_string())?;
    if url.scheme() != "https" {
        return Err("只支持 https 链接".into());
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let mut m = if is_civitai(&host) {
        resolve_civitai(app, &url, folder, folders, default).await?
    } else if host == "huggingface.co" {
        resolve_hf(app, &url, folder.unwrap_or(default)).await?
    } else {
        let filename = url.path_segments().and_then(|mut s| s.next_back()).unwrap_or("").to_string();
        ExtraModel {
            url: url.to_string(),
            folder: folder.unwrap_or(default).to_string(),
            name: filename.clone(),
            filename,
            page: url.to_string(),
            ..ExtraModel::default()
        }
    };
    m.filename = sanitize_filename(&m.filename)?;
    m.id = auth::random_token(8);
    Ok(m)
}

fn models_setting<'a>(m: &'a Manifest, setting: &str) -> Result<&'a Setting, String> {
    m.settings
        .iter()
        .find(|s| s.id == setting && s.kind == "models")
        .ok_or_else(|| format!("没有 models 类型的设置项「{setting}」"))
}

/// Add an extra model to a `models` setting from a link.
pub async fn add_model(app: &AppState, id: &str, setting: &str, url: &str, folder: &str) -> Result<ExtraModel, String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    let m = inst.manifest.as_ref().ok_or("plugin.yaml 有错误，先修好它")?;
    let s = models_setting(m, setting)?;
    let folders: Vec<String> = s.folder_list().into_iter().map(|f| f.0).collect();
    let default = s.default_folder().ok_or("这个设置没有文件夹选项")?;
    let folder = Some(folder.trim()).filter(|f| !f.is_empty());
    if folder.is_some_and(|f| !folders.iter().any(|x| x == f)) {
        return Err("不支持这个文件夹".into());
    }
    let model = resolve_model(app, url, folder, &folders, &default).await?;
    let entry = serde_json::to_value(&model).map_err(|e| e.to_string())?;
    let setting_id = setting.to_string();
    let added = model.clone();
    app.update_config(move |c| {
        let cfg = c.plugins.entry(id.to_string()).or_default();
        let list = cfg.settings.entry(setting_id).or_insert_with(|| json!([]));
        if !list.is_array() {
            *list = json!([]);
        }
        let Some(arr) = list.as_array_mut() else { return Err("设置的值不对".into()) };
        let same = |v: &Value| {
            v.get("url").and_then(Value::as_str) == Some(model.url.as_str())
                && v.get("filename").and_then(Value::as_str) == Some(model.filename.as_str())
        };
        if arr.iter().any(same) {
            return Err("已经添加过这个模型".into());
        }
        if arr.len() >= MAX_MODELS {
            return Err(format!("最多添加 {MAX_MODELS} 个模型"));
        }
        arr.push(entry);
        Ok(())
    })?;
    Ok(added)
}

/// Remove an extra model from a `models` setting; returns whether it was there.
pub fn remove_model(app: &AppState, id: &str, setting: &str, mid: &str) -> Result<bool, String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    if let Some(m) = &inst.manifest {
        models_setting(m, setting)?;
    }
    app.update_config(|c| {
        let Some(arr) = c.plugins.get_mut(id).and_then(|p| p.settings.get_mut(setting)).and_then(Value::as_array_mut) else {
            return Ok(false);
        };
        let before = arr.len();
        arr.retain(|v| v.get("id").and_then(Value::as_str) != Some(mid));
        Ok(arr.len() != before)
    })
}

/// When each model's trigger-word lookup was last tried (a failed one is not retried for a while).
static TRIGGER_LOOKUPS: LazyLock<Mutex<HashMap<String, std::time::Instant>>> = LazyLock::new(Default::default);

const TRIGGER_RETRY: Duration = Duration::from_secs(6 * 3600);

fn civitai_version(url: &str) -> Option<String> {
    let v = url.strip_prefix("https://civitai.com/api/download/models/")?;
    let v = v.split(['?', '/']).next()?;
    (!v.is_empty() && v.chars().all(|c| c.is_ascii_digit())).then(|| v.to_string())
}

/// Look up the trigger words of Civitai models added before they were recorded.
pub fn backfill_triggers(app: &AppState) {
    let cfgs = app.plugin_configs();
    // (plugin, setting, model id, version)
    let mut todo: Vec<(String, String, String, String)> = Vec::new();
    for inst in all(app) {
        let (Some(m), Some(cfg)) = (inst.manifest.as_ref(), cfgs.get(&inst.id)) else { continue };
        for s in m.settings.iter().filter(|s| s.kind == "models") {
            for e in model_entries(s, cfg) {
                let Some(version) = e.trained_words.is_none().then(|| civitai_version(&e.url)).flatten() else { continue };
                let now = std::time::Instant::now();
                let mut lookups = TRIGGER_LOOKUPS.lock().unwrap();
                let key = format!("{}/{}/{}", inst.id, s.id, e.id);
                if lookups.get(&key).is_some_and(|t| now.duration_since(*t) < TRIGGER_RETRY) {
                    continue;
                }
                lookups.insert(key, now);
                todo.push((inst.id.clone(), s.id.clone(), e.id.clone(), version));
            }
        }
    }
    if todo.is_empty() {
        return;
    }
    let app = app.clone();
    tokio::spawn(async move {
        let token = app.tokens().civitai;
        let mut found = Vec::new();
        for (plugin, setting, id, version) in &todo {
            let url = format!("https://civitai.com/api/v1/model-versions/{version}");
            if let Ok(v) = civitai_get(&app, &token, &url).await {
                found.push((plugin.clone(), setting.clone(), id.clone(), civitai_triggers(&v)));
            }
        }
        let changed = !found.is_empty()
            && app
                .update_config(move |c| {
                    for (plugin, setting, id, words) in found {
                        let list = c.plugins.get_mut(&plugin).and_then(|p| p.settings.get_mut(&setting)).and_then(Value::as_array_mut);
                        for e in list.into_iter().flatten() {
                            if e.get("id").and_then(Value::as_str) == Some(id.as_str()) {
                                e["trained_words"] = json!(words);
                            }
                        }
                    }
                    Ok(())
                })
                .is_ok();
        if changed {
            push(&app);
        }
    });
}

fn model_entries(s: &Setting, cfg: &PluginConfig) -> Vec<ExtraModel> {
    cfg.settings
        .get(&s.id)
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect())
        .unwrap_or_default()
}

/// Where an extra model goes on the machine (`${…}` still in it).
fn model_path(s: &Setting, e: &ExtraModel) -> Option<String> {
    let folders = s.folder_list();
    let default = s.default_folder();
    let dir = folders
        .iter()
        .find(|f| f.0 == e.folder)
        .or_else(|| folders.iter().find(|f| Some(&f.0) == default.as_ref()))?;
    sanitize_filename(&e.filename).ok()?;
    Some(format!("{}/{}", dir.1.trim_end_matches('/'), e.filename))
}

/// The entries of a `models` setting with their paths on the machine, for `settings.json`.
fn resolved_models(s: &Setting, cfg: &PluginConfig) -> Vec<Value> {
    model_entries(s, cfg)
        .into_iter()
        .filter_map(|e| {
            let path = model_path(s, &e)?;
            let mut v = serde_json::to_value(&e).ok()?;
            v["path"] = json!(path);
            Some(v)
        })
        .collect()
}

// ---------- deployment ----------

/// The variant a deployment picks on a machine: the first whose `when` matches, else the first.
pub fn auto_variant<'a>(m: &'a Manifest, label: &str, vram: Option<f64>) -> Option<&'a Variant> {
    m.variants.iter().find(|v| when_matches(v.when.as_ref(), label, vram)).or_else(|| m.variants.first())
}

fn when_matches(w: Option<&When>, label: &str, vram: Option<f64>) -> bool {
    let Some(w) = w else { return true };
    if let Some(re) = &w.gpu {
        if !regex::Regex::new(re).is_ok_and(|r| r.is_match(label)) {
            return false;
        }
    }
    if w.min_vram_gb.is_some_and(|min| !vram.is_some_and(|v| v >= min)) {
        return false;
    }
    if w.max_vram_gb.is_some_and(|max| !vram.is_some_and(|v| v <= max)) {
        return false;
    }
    true
}

fn env_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Bool(b) => (if *b { "1" } else { "0" }).to_string(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn download_json(d: &Download) -> Value {
    json!({
        "url": d.url.trim(),
        "path": d.path,
        "size": d.size,
        "sha256": d.sha256.clone().unwrap_or_default(),
        "when": d.when.clone().unwrap_or_else(|| "start".into()),
        "name": d.name.clone().unwrap_or_default(),
    })
}

/// What changes on running machines at once: the live settings and the extra models.
pub struct Live {
    /// The live settings' ids (non-secret) and `models` settings' ids.
    ids: Vec<String>,
    settings: Map<String, Value>,
    models: Vec<Value>,
    sig: String,
}

fn live_of(m: &Manifest, cfg: &PluginConfig) -> Live {
    let mut ids = Vec::new();
    let mut settings = Map::new();
    let mut models = Vec::new();
    let mut secrets = Sha256::new();
    for s in m.settings.iter().filter(|s| s.live()) {
        match s.kind.as_str() {
            "models" => {
                ids.push(s.id.clone());
                settings.insert(s.id.clone(), Value::Array(resolved_models(s, cfg)));
                for e in model_entries(s, cfg) {
                    if let Some(path) = model_path(s, &e) {
                        models.push(json!({ "id": e.id, "name": e.name, "url": e.url, "path": path, "size": e.size }));
                    }
                }
            }
            "secret" => {
                // only its hash: a changed secret changes the signature
                secrets.update(s.id.as_bytes());
                secrets.update([0u8]);
                secrets.update(cfg.settings.get(&s.id).and_then(Value::as_str).unwrap_or("").as_bytes());
                secrets.update([0u8]);
            }
            _ => {
                ids.push(s.id.clone());
                if let Some(v) = effective_value(s, cfg) {
                    settings.insert(s.id.clone(), v);
                }
            }
        }
    }
    let secrets: String = secrets.finalize().iter().map(|b| format!("{b:02x}")).collect();
    let sig = auth::sha256_hex(json!({ "s": settings, "m": models, "x": secrets }).to_string().as_bytes())[..16].to_string();
    Live { ids, settings, models, sig }
}

/// The live part of a plugin as it is now.
pub fn live_part(app: &AppState, inst: &Installed) -> Option<Live> {
    let m = inst.manifest.as_ref()?;
    Some(live_of(m, &app.plugin_config(&inst.id)))
}

/// Put the live part into a deployment resolved earlier.
pub fn apply_live(frozen: &mut Value, live: &Live) {
    if let Some(s) = frozen.get_mut("settings").and_then(Value::as_object_mut) {
        for id in &live.ids {
            match live.settings.get(id) {
                Some(v) => {
                    s.insert(id.clone(), v.clone());
                }
                None => {
                    s.remove(id);
                }
            }
        }
    }
    if let Some(o) = frozen.as_object_mut() {
        o.insert("live".into(), json!({ "sig": live.sig, "models": live.models }));
    }
}

/// A deployment resolved from the plugin's description and settings. `frozen` is the
/// `DeployConfig` without secrets (tokens, Authorization headers, secret settings): `wire`
/// adds them when it is sent, so they never reach runtime.json.
pub struct Plan {
    pub name: String,
    pub variant: String,
    pub variant_name: String,
    pub vram_gb: f64,
    pub package: String,
    /// The package's machine signature (`Installed::machine_sig`).
    pub machine_sig: String,
    /// Where the plugin's own page starts, when it has one.
    pub web_path: Option<String>,
    pub mirror: bool,
    pub mirror_skip: Vec<String>,
    pub frozen: Value,
    /// The download tokens the plugin declares.
    pub tokens: Vec<String>,
    /// Its secret settings' ids.
    pub secrets: Vec<String>,
}

/// Check that a plugin can be deployed on a machine and resolve the deployment.
pub fn plan(app: &AppState, inst: &Installed, variant: Option<&str>, label: &str, vram: Option<f64>, nonce: &str) -> Result<Plan, String> {
    let m = inst.valid().ok_or_else(|| format!("插件「{}」的文件有错误，修好后才能部署", inst.name()))?;
    if let Some(ph) = &m.placeholder {
        return Err(format!("「{}」还不能部署：{ph}", m.name));
    }
    let cfg = app.plugin_config(&inst.id);
    if !cfg.enabled {
        return Err(format!("插件「{}」已停用", m.name));
    }
    for s in &m.settings {
        let value = match s.kind.as_str() {
            "secret" => cfg.settings.get(&s.id).cloned(),
            _ => effective_value(s, &cfg),
        };
        if s.required && is_empty_value(value.as_ref()) {
            return Err(format!("请先在「插件」页填好「{}」的设置「{}」", m.name, s.label()));
        }
    }
    if m.gpu == "required" && !label.starts_with("GPU") {
        return Err(format!("「{}」需要 GPU，这台机器（{label}）没有", m.name));
    }
    let chosen = match variant.map(str::trim).filter(|v| !v.is_empty()) {
        Some(v) => Some(m.variants.iter().find(|x| x.id == v).ok_or_else(|| format!("「{}」没有变体「{v}」", m.name))?),
        None => auto_variant(m, label, vram),
    };

    let mut env = Map::new();
    env.insert("CG_GPU".into(), json!(label));
    env.insert("CG_VRAM_GB".into(), json!(vram.map(|v| v.to_string()).unwrap_or_default()));
    for (k, v) in &m.machine.env {
        env.insert(k.clone(), json!(v));
    }
    if let Some(v) = chosen {
        for (k, val) in &v.env {
            env.insert(k.clone(), json!(val));
        }
    }
    let mut settings = Map::new();
    let mut secrets = Vec::new();
    for s in &m.settings {
        match s.kind.as_str() {
            "secret" => secrets.push(s.id.clone()),
            "models" => {
                settings.insert(s.id.clone(), Value::Array(resolved_models(s, &cfg)));
            }
            kind => {
                if let Some(v) = effective_value(s, &cfg) {
                    if matches!(kind, "text" | "number" | "bool" | "select") {
                        env.insert(format!("CG_SET_{}", s.id.to_ascii_uppercase()), json!(env_text(&v)));
                    }
                    settings.insert(s.id.clone(), v);
                }
            }
        }
    }
    let downloads: Vec<Value> = m.downloads.iter().chain(chosen.iter().flat_map(|v| v.downloads.iter())).map(download_json).collect();
    let syncs: Vec<Value> = m
        .syncs
        .iter()
        .map(|s| {
            json!({
                "name": s.name,
                "path": s.path,
                "mode": s.mode,
                "restore": s.restore.clone().unwrap_or_else(|| "start".into()),
                "max_file": s.max_file_mb.unwrap_or(200) << 20,
                "kinds": s.kinds,
                "exclude": s.exclude,
            })
        })
        .collect();
    let live = live_of(m, &cfg);
    let web = m.web_ui.as_ref();
    let frozen = json!({
        "plugin": inst.id,
        "name": m.name,
        "version": m.version,
        "nonce": nonce,
        "package": inst.sig,
        "variant": chosen.map(|v| v.id.clone()),
        "env": env,
        "settings": settings,
        "setup": m.machine.setup,
        "start": m.machine.start,
        "health": m.machine.health,
        "ready_timeout": m.machine.ready_timeout.unwrap_or(600),
        "background": m.machine.background,
        "restart": m.machine.restart.unwrap_or(true),
        "stop_timeout": m.machine.stop_timeout.unwrap_or(15),
        "downloads": downloads,
        "syncs": syncs,
        "mirror": web.is_some_and(|w| w.mirror),
        "live": { "sig": live.sig, "models": live.models },
    });
    Ok(Plan {
        name: m.name.clone(),
        variant: chosen.map(|v| v.id.clone()).unwrap_or_default(),
        variant_name: chosen.map(Variant::display_name).unwrap_or_default(),
        vram_gb: chosen.map(|v| v.vram_gb).unwrap_or(m.vram_gb),
        package: inst.sig.clone(),
        machine_sig: inst.machine_sig.clone(),
        web_path: web.map(WebUi::start_path),
        mirror: web.is_some_and(|w| w.mirror),
        mirror_skip: web.map(WebUi::skip).unwrap_or_default(),
        frozen,
        tokens: m.tokens.clone(),
        secrets,
    })
}

/// A resolved deployment as sent to the agent: with the declared tokens (env and the
/// Authorization headers of their sites' downloads) and the secret settings, as they are now.
pub fn wire(frozen: &Value, declared: &[String], secrets: &[String], settings: &Map<String, Value>, tokens: &Tokens) -> Value {
    let mut v = frozen.clone();
    let declares = |name: &str| declared.iter().any(|t| t == name);
    let hf = Some(tokens.huggingface.as_str()).filter(|t| !t.is_empty() && declares("huggingface"));
    let civitai = Some(tokens.civitai.as_str()).filter(|t| !t.is_empty() && declares("civitai"));
    if let Some(env) = v.get_mut("env").and_then(Value::as_object_mut) {
        if let Some(t) = hf {
            env.insert("HF_TOKEN".into(), json!(t));
        }
        if let Some(t) = civitai {
            env.insert("CIVITAI_TOKEN".into(), json!(t));
        }
    }
    add_headers(v.get_mut("downloads").and_then(Value::as_array_mut), hf, civitai);
    add_headers(v.get_mut("live").and_then(|l| l.get_mut("models")).and_then(Value::as_array_mut), hf, civitai);
    if let Some(s) = v.get_mut("settings").and_then(Value::as_object_mut) {
        for id in secrets {
            if let Some(val) = settings.get(id).filter(|x| x.as_str().is_some_and(|t| !t.is_empty())) {
                s.insert(id.clone(), val.clone());
            }
        }
    }
    v
}

fn add_headers(list: Option<&mut Vec<Value>>, hf: Option<&str>, civitai: Option<&str>) {
    for item in list.into_iter().flatten() {
        let headers = headers_for(item.get("url").and_then(Value::as_str).unwrap_or(""), hf, civitai);
        if let Some(o) = item.as_object_mut() {
            o.insert("headers".into(), headers);
        }
    }
}

// ---------- what the page gets ----------

fn web_ui_json(m: &Manifest) -> Value {
    match &m.web_ui {
        Some(w) => json!({
            "title": w.title.clone().unwrap_or_else(|| m.name.clone()),
            "path": w.start_path(),
            "mirror": w.mirror,
            "mirror_skip": w.skip(),
        }),
        None => Value::Null,
    }
}

fn plugin_json(inst: &Installed, cfg: &PluginConfig) -> Value {
    let builtin = builtins().iter().find(|b| b.id == inst.id).map(|b| json!({ "version": b.version }));
    match &inst.manifest {
        Some(m) => json!({
            "id": inst.id,
            "name": m.name,
            "version": m.version,
            "kind": m.kind,
            "description": m.description.clone().unwrap_or_default(),
            "author": m.author.clone().unwrap_or_default(),
            "enabled": cfg.enabled,
            "builtin": builtin,
            "gpu": m.gpu,
            "vram_gb": m.vram_gb,
            "variants": m.variants.iter().map(|v| json!({
                "id": v.id,
                "name": v.display_name(),
                "vram_gb": v.vram_gb,
                "when": v.when,
            })).collect::<Vec<_>>(),
            "settings_schema": schema(m),
            "settings": settings_view(m, cfg),
            "tokens": m.tokens,
            "web_ui": web_ui_json(m),
            // as read with its types, absent keys null; null when `page:` is absent or does not read
            "page": m.spec,
            "api": m.api.as_ref().map(Api::json),
            "placeholder": m.placeholder,
            "package": inst.sig,
            "problems": inst.problems,
        }),
        None => json!({
            "id": inst.id,
            "name": inst.id,
            "version": "",
            "kind": "other",
            "description": "",
            "author": "",
            "enabled": cfg.enabled,
            "builtin": builtin,
            "gpu": "none",
            "vram_gb": 0,
            "variants": [],
            "settings_schema": [],
            "settings": {},
            "tokens": [],
            "web_ui": null,
            "page": null,
            "api": null,
            "placeholder": null,
            "package": inst.sig,
            "problems": inst.problems,
        }),
    }
}

/// One installed plugin as `GET /api/plugins` shows it.
pub fn plugin_view(app: &AppState, id: &str) -> Option<Value> {
    let inst = get(app, id)?;
    Some(plugin_json(&inst, &app.plugin_config(id)))
}

/// `GET /api/plugins`.
pub fn overview(app: &AppState) -> Value {
    let cfgs = app.plugin_configs();
    let installed = all(app);
    let plugins: Vec<Value> =
        installed.iter().map(|i| plugin_json(i, &cfgs.get(&i.id).cloned().unwrap_or_default())).collect();
    let dismissed_ids = app.plugins_dismissed();
    let dismissed: Vec<Value> = builtins()
        .iter()
        .filter(|b| dismissed_ids.contains(&b.id) && !installed.iter().any(|i| i.id == b.id))
        .map(|b| json!({ "id": b.id, "name": b.name, "version": b.version }))
        .collect();
    json!({
        "agent_version": crate::agent::AGENT_VERSION.as_str(),
        "plugins": plugins,
        "dismissed": dismissed,
        "tokens": tokens_view(app),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_unedited_builtin_is_updated() {
        assert!(should_update("a", Some("a"), "b"), "unedited: the recorded package");
        assert!(!should_update("edited", Some("a"), "b"), "edited is left alone");
        assert!(!should_update("a", None, "b"), "nothing recorded, nothing updated");
        assert!(!should_update("b", Some("b"), "b"), "already the bundled one");
    }

    /// The per-file hashing gives what an independent implementation (Node) gives for the same
    /// two files, so recorded signatures stay valid.
    #[test]
    fn package_hashing_is_unchanged() {
        let mut h = Sha256::new();
        add_file(&mut h, "README.md", b"hello\n");
        add_file(&mut h, "plugin.yaml", b"id: x\n");
        assert_eq!(hex_digest(h), "814ceb3d288c86f0b3ab9c93bec5041557334f3c5b040bb8c9a6164e3d8f9a35");
    }

    #[test]
    fn the_machine_part_of_plugin_yaml_leaves_out_the_page_and_comments() {
        let a: &[u8] = b"id: x\nname: X # a name\npage:\n  runner: comfyui\n";
        let b: &[u8] = b"# changed\nid: x\nname: X\npage:\n  runner: http\n  title: T\n";
        let c: &[u8] = b"id: x\nname: Y\npage:\n  runner: comfyui\n";
        assert_eq!(machine_manifest(a), machine_manifest(b));
        assert_ne!(machine_manifest(a), machine_manifest(c));
        // text that does not read counts as it is
        assert_eq!(machine_manifest(b"a: [\n"), b"a: [\n".to_vec());
        // `api:` is left out too: an edit there asks for no redeploy
        let d: &[u8] = b"id: x\nname: X\napi:\n  kind: openai-chat\n";
        let e: &[u8] = b"id: x\nname: X\napi:\n  kind: openai-chat\n  image_max_px: 512\n";
        assert_eq!(machine_manifest(d), machine_manifest(e));
        assert_eq!(machine_manifest(d), machine_manifest(b"id: x\nname: X\n"));
    }

    /// What machines do not use asks for no redeploy: README.md at the package's root, the page's
    /// build file, the page part of plugin.yaml. A deployment recorded while README.md still counted
    /// carries the signature as it was computed then.
    #[test]
    fn the_machine_signature_leaves_out_what_machines_do_not_use() {
        let yaml = "id: x\nname: X\npage:\n  runner: comfyui\n";
        let files = |readme: &'static str, build: &'static str, yaml: &'static str, setup: &'static str| {
            vec![("README.md", readme), ("build.js", build), ("docs/README.md", "notes"), ("plugin.yaml", yaml), ("setup.py", setup)]
        };
        let sigs = |files: Vec<(&'static str, &'static str)>| {
            sign(files.into_iter().map(|(rel, data)| (rel, data.as_bytes().to_vec())), Some("build.js"))
        };
        let base = sigs(files("hello", "build()", yaml, "run()"));
        // the description: another package, the same one for machines
        let readme = sigs(files("hello, world", "build()", yaml, "run()"));
        assert_ne!(readme.0, base.0);
        assert_eq!(readme.1, base.1);
        assert_ne!(readme.2, base.2, "it counted before");
        // the build file and the page: the same for machines, then and now
        let page = sigs(files("hello", "build(2)", "id: x\nname: X\npage:\n  runner: http\n", "run()"));
        assert_eq!((&page.1, &page.2), (&base.1, &base.2));
        // a script: another one
        let script = sigs(files("hello", "build()", yaml, "run(2)"));
        assert_ne!(script.1, base.1);
        assert_ne!(script.2, base.2);
        // README.md at the root only, however it is spelled
        let mut spelled = files("hello again", "build()", yaml, "run()");
        spelled[0].0 = "Readme.MD";
        assert_eq!(sigs(spelled).1, base.1);
        let mut inner = files("hello", "build()", yaml, "run()");
        inner[2].1 = "other notes";
        assert_ne!(sigs(inner).1, base.1);
        // the signature from before, as a panel from before made it
        let mut h = Sha256::new();
        add_file(&mut h, "README.md", b"hello");
        add_file(&mut h, "docs/README.md", b"notes");
        add_file(&mut h, "plugin.yaml", &machine_manifest(yaml.as_bytes()));
        add_file(&mut h, "setup.py", b"run()");
        assert_eq!(base.2, hex_digest(h));
    }

    const API_BASE: &str = "id: api-test
name: 接口测试
version: 1.0.0
kind: chat
placeholder: 还没有接模型
settings:
  - id: model_name
    type: text
    label: 模型名
    pattern: '^[a-z]+$'
    pattern_message: 只能用小写字母
  - id: note
    type: textarea
machine:
  start: bash start.sh
api:
  kind: openai-chat
  path: /v1
  caps: llamacpp
  model_setting: model_name
  image_max_px: 1024
";

    fn api_problems(text: &str) -> Vec<(String, String)> {
        let (m, problems) = check_manifest(text, None);
        assert!(m.is_some(), "must read: {problems:?}");
        problems.into_iter().map(|p| (p.path, p.message)).collect()
    }

    #[test]
    fn a_plugin_with_api_pattern_and_placeholder_passes() {
        let found = api_problems(API_BASE);
        assert!(found.is_empty(), "{found:?}");
        let (m, _) = check_manifest(API_BASE, None);
        let m = m.unwrap();
        let api = m.api.as_ref().unwrap();
        assert_eq!((api.path(), api.caps(), api.expose(), api.vision(), api.image_max_px()), ("/v1", "llamacpp", true, false, 1024));
        assert_eq!(m.placeholder.as_deref(), Some("还没有接模型"));
        let j = api.json();
        assert_eq!(j["kind"], "openai-chat");
        assert_eq!(j["model_setting"], "model_name");
        let plain = Api { kind: "openai-chat".into(), path: None, caps: None, model_setting: None, expose: None, vision: None, image_max_px: None };
        let j = plain.json();
        assert_eq!((j["path"].as_str(), j["caps"].as_str(), j["expose"].as_bool()), (Some("/v1"), Some("none"), Some(true)));
        assert_eq!((j["vision"].as_bool(), j["image_max_px"].as_u64()), (Some(false), Some(1536)));
        assert!(j["model_setting"].is_null());
        let sch = schema(&m);
        assert_eq!(sch[0]["pattern"], "^[a-z]+$");
        assert_eq!(sch[0]["pattern_message"], "只能用小写字母");
        assert!(sch[1].get("pattern").is_none());
    }

    #[test]
    fn an_empty_api_means_no_api() {
        for api in ["api: {}\n", "api:\n"] {
            let text = format!("id: api-empty\nname: 空接口\nversion: 1.0.0\nkind: other\n{api}");
            let (m, problems) = check_manifest(&text, None);
            assert!(problems.is_empty(), "{api:?}: {problems:?}");
            let m = m.unwrap();
            assert!(m.api.is_none(), "{api:?}");
            let inst = Installed {
                id: "api-empty".into(),
                dir: PathBuf::new(),
                manifest: Some(m),
                problems: Vec::new(),
                sig: String::new(),
                machine_sig: String::new(),
                machine_sig_before: String::new(),
            };
            assert!(api_of(&inst).is_none());
            assert!(plugin_json(&inst, &PluginConfig::default())["api"].is_null());
        }
    }

    #[test]
    fn an_api_without_kind_is_refused() {
        let text = "id: api-nokind\nname: 接口\nversion: 1.0.0\nkind: other\nmachine:\n  start: bash start.sh\napi:\n  path: /v1\n";
        let found = api_problems(text);
        assert!(found.iter().any(|(p, m)| p.starts_with("api") && m.contains("缺少必填的键「kind」")), "{found:?}");
    }

    #[test]
    fn api_pattern_and_placeholder_mistakes_are_reported() {
        let cases: &[(&str, &str, &str, &str)] = &[
            ("  kind: openai-chat\n", "  kind: openai-audio\n", "api.kind", "api.kind 只能是 openai-chat"),
            ("  path: /v1\n", "  path: v1\n", "api.path", "api.path 要以 / 开头，不能有 ..、? 或 #"),
            ("  path: /v1\n", "  path: /v1/../x\n", "api.path", "不能有 .."),
            ("  path: /v1\n", "  path: /v1?x=1\n", "api.path", "不能有 .."),
            ("  caps: llamacpp\n", "  caps: other\n", "api.caps", "api.caps 只能是 llamacpp 或 none"),
            ("  model_setting: model_name\n", "  model_setting: note\n", "api.model_setting", "text 类型的设置"),
            ("  model_setting: model_name\n", "  model_setting: nope\n", "api.model_setting", "text 类型的设置"),
            ("  image_max_px: 1024\n", "  image_max_px: 100\n", "api.image_max_px", "256～4096"),
            ("  image_max_px: 1024\n", "  image_max_px: 5000\n", "api.image_max_px", "256～4096"),
            ("machine:\n  start: bash start.sh\n", "machine:\n  health: /health\n", "api", "有 api 就要有 machine.start"),
            ("  image_max_px: 1024\n", "  vision: true\n", "api.vision", "vision 只用于 caps: none"),
            ("    type: text\n", "    type: select\n    options: [a]\n", "settings[0].pattern", "pattern 只用于 text 类型"),
            ("    pattern: '^[a-z]+$'\n", "    pattern: '(?=a)'\n", "settings[0].pattern", "请用简单一点的写法"),
            ("    pattern_message: 只能用小写字母\n", "    pattern_message: 只能用小写字母\n    default: 1\n", "settings[0].default", "要是文字"),
            ("    pattern: '^[a-z]+$'\n    ", "    ", "settings[0].pattern_message", "要和 pattern 一起写"),
            ("placeholder: 还没有接模型\n", "placeholder: \"\"\n", "placeholder", "不能为空"),
        ];
        for &(from, to, path, msg) in cases {
            assert_eq!(API_BASE.matches(from).count(), 1, "{from:?} must occur once");
            let found = api_problems(&API_BASE.replacen(from, to, 1));
            assert!(found.iter().any(|(p, m)| p == path && m.contains(msg)), "{from:?} -> {to:?}: expected {path}: {msg}, got {found:?}");
        }
        let long = format!("placeholder: {}\n", "长".repeat(301));
        let found = api_problems(&API_BASE.replacen("placeholder: 还没有接模型\n", &long, 1));
        assert!(found.iter().any(|(p, m)| p == "placeholder" && m.contains("最多 300")), "{found:?}");
        // `vision: true` goes with caps: none
        let ok = API_BASE.replacen("  caps: llamacpp\n", "  caps: none\n  vision: true\n", 1);
        assert!(api_problems(&ok).is_empty());
    }

    #[test]
    fn a_text_value_must_match_the_settings_pattern() {
        let s: Setting = serde_yaml::from_str("id: u\ntype: text\nlabel: 链接\npattern: '^[a-z]+$'\npattern_message: 只能用小写字母\n").unwrap();
        assert!(check_setting_pattern(&s, "abc").is_ok());
        assert!(check_setting_pattern(&s, "").is_ok());
        assert_eq!(check_setting_pattern(&s, "ABC"), Err("只能用小写字母".to_string()));
        let s: Setting = serde_yaml::from_str("id: u\ntype: text\nlabel: 链接\npattern: '^[a-z]+$'\n").unwrap();
        assert_eq!(check_setting_pattern(&s, "ABC"), Err("「链接」的格式不对".to_string()));
        let s: Setting = serde_yaml::from_str("id: u\ntype: text\n").unwrap();
        assert!(check_setting_pattern(&s, "ABC").is_ok());
    }

    #[test]
    fn the_build_file_must_be_there_and_small() {
        let text = "id: x\npage:\n  build: build.js\n";
        let small = [("build.js".to_string(), 1000u64)];
        let big = [("build.js".to_string(), page::MAX_BUILD + 1)];
        assert!(build_problem(text, "build.js", &small).is_none());
        let p = build_problem(text, "build.js", &big).expect("too big");
        assert_eq!((p.path.as_str(), p.line), ("page.build", 3));
        assert!(p.message.contains("太大"), "{p:?}");
        let p = build_problem(text, "build.js", &[]).expect("missing");
        assert!(p.message.contains("找不到"), "{p:?}");
    }
}
