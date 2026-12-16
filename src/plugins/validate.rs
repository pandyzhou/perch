//! Parse plugin.yaml, check its values and locate problems in the original text.

use std::{collections::{BTreeMap, HashSet}, sync::LazyLock};

use serde::Serialize;
use serde_json::Value;

use crate::page;
use super::{manifest::COMFY_DIR, Download, Manifest, Setting, SyncDecl, COMFY_RUNTIME, MANIFEST, TOKEN_NAMES};

const MAX_PATH: usize = 200;
/// Ids that would collide with the panel's own addresses under /api/plugins/.
const RESERVED_IDS: [&str; 7] = ["install", "machines", "deploy", "stop", "log", "agent", "builtin"];
const PLUGIN_KINDS: [&str; 4] = ["image", "chat", "speech", "other"];
const SETTING_TYPES: [&str; 7] = ["text", "textarea", "number", "bool", "select", "secret", "models"];
const API_KINDS: [&str; 1] = ["openai-chat"];
const API_CAPS: [&str; 2] = ["llamacpp", "none"];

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

/// Workflow names must be printable and cannot contain URL escapes, queries or fragments.
static NON_PRINTABLE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"[^\pL\pM\pN\pP\pS ]").unwrap());

fn valid_comfy_workflow(path: &str) -> bool {
    check_rel_path(path).is_ok()
        && !path.contains([':', '?', '#', '%'])
        && !NON_PRINTABLE.is_match(path)
        && path.rsplit('/').next().and_then(|name| name.strip_suffix(".json")).is_some_and(|stem| !stem.trim().is_empty())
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
    pub(super) fn whole(message: String) -> Self {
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

pub(super) fn select_options(s: &Setting) -> Vec<(String, String)> {
    s.options.iter().flatten().filter_map(|v| select_option(v).ok()).collect()
}

pub(super) fn scalar_text(v: &Value) -> Option<String> {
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

static SYNC_VAR: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}").unwrap());

/// Every participant must agree on the same three folders, even after the plugin
/// currently doing the sync stops. Fill omissions without changing the package on disk.
fn shared_comfy(m: &mut Manifest, c: &mut Checker) {
    match m.machine.runtime.as_deref() {
        None => {
            if m.machine.workflow.is_some() {
                c.err("machine.workflow", "默认工作流需要 machine.runtime: comfyui");
            }
            return;
        }
        Some(COMFY_RUNTIME) => {}
        Some(_) => {
            c.err("machine.runtime", "共享运行环境只能是 comfyui");
            return;
        }
    }
    if m.machine.start.is_some() {
        c.err("machine.start", "共享 ComfyUI 由代理程序启动，不能再写 machine.start");
    }
    if !m.machine.workflow.as_deref().is_some_and(valid_comfy_workflow) {
        c.err("machine.workflow", "请填写 workflows 目录内的 .json 文件相对路径，不能有 ..、反斜杠、:、?、# 或 %（最多 200 字节）");
    }
    let mut check_dir = |path: &str, env: &BTreeMap<String, String>| {
        if env.get("COMFY_DIR").is_some_and(|dir| dir != COMFY_DIR) {
            c.err(format!("{path}.env.COMFY_DIR"), format!("共享 ComfyUI 的安装目录固定为 {COMFY_DIR}"));
        }
    };
    check_dir("machine", &m.machine.env);
    for (i, variant) in m.variants.iter().enumerate() {
        check_dir(&format!("variants[{i}]"), &variant.env);
    }

    for (name, folder, mode, mb, exclude) in [
        ("user", "user/default", "shared", 50, Some("ComfyUI-Manager/cache")),
        ("input", "input", "uploads", 200, None),
        ("output", "output", "outputs", 1024, Some("_output_images_will_be_put_here")),
    ] {
        let standard = SyncDecl {
            name: name.into(), path: format!("${{COMFY_DIR}}/{folder}"), mode: mode.into(),
            restore: None, max_file_mb: Some(mb), exclude: exclude.into_iter().map(str::to_string).collect(),
            kinds: if mode == "uploads" { vec!["image".into(), "audio".into(), "video".into()] } else { vec![] },
        };
        let root = std::path::Path::new(COMFY_DIR).join(folder);
        let mut declared = false;
        for (i, sync) in m.syncs.iter_mut().enumerate() {
            let path = sync.path.trim().replace("${COMFY_DIR}", COMFY_DIR);
            if sync.name != name {
                // Private syncs can also refer to a shared folder via a machine or variant variable.
                let overlaps = |env: &BTreeMap<String, String>| {
                    let expanded = SYNC_VAR.replace_all(&path, |var: &regex::Captures<'_>| {
                        env.get(&var[1]).or_else(|| m.machine.env.get(&var[1])).cloned().unwrap_or_else(|| var[0].to_owned())
                    });
                    let other = std::path::Path::new(expanded.as_ref());
                    other.starts_with(&root) || root.starts_with(other)
                };
                if overlaps(&m.machine.env) || m.variants.iter().any(|v| overlaps(&v.env)) {
                    c.err(format!("syncs[{i}].path"), format!("这个目录和共享 ComfyUI 的 {name} 同步重叠"));
                }
                continue;
            }
            declared = true;
            if std::path::Path::new(&path) != root || sync.mode != mode || sync.restore.as_deref().is_some_and(|r| r != "start")
                || sync.max_file_mb.is_some_and(|size| size != mb)
                || (!sync.exclude.is_empty() && sync.exclude != standard.exclude)
                || (!sync.kinds.is_empty() && (sync.kinds.len() != standard.kinds.len() || !standard.kinds.iter().all(|k| sync.kinds.contains(k))))
            {
                c.err(format!("syncs[{i}]"), format!("共享 ComfyUI 的 {name} 同步声明冲突；可删除这项，使用默认声明（{mode}，{}）", standard.path));
            } else {
                *sync = standard.clone();
            }
        }
        if !declared {
            m.syncs.push(standard);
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
        if mc.start.is_none() && mc.runtime.as_deref() != Some(COMFY_RUNTIME) {
            c.err("web_ui", "有 web_ui 就要有 machine.start 或 machine.runtime: comfyui（页面由服务提供）");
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
    shared_comfy(&mut m, &mut c);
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
pub(super) fn build_problem(text: &str, build: &str, files: &[(String, u64)]) -> Option<Problem> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comfy_requires_a_workflow_and_owns_its_start_directory_and_syncs() {
        let check = |machine: &str, extra: &str| {
            let text = format!("id: example\nname: Example\nversion: 1.0.0\nkind: other\nmachine:\n  {machine}\n{extra}");
            check_manifest(&text, None).1.into_iter().map(|p| p.path).collect::<Vec<_>>()
        };
        let shared = "runtime: comfyui\n  workflow: 子目录/test.json";
        assert!(check(shared, "web_ui: {mirror: true}").is_empty());
        assert_eq!(check("runtime: other", ""), ["machine.runtime"]);
        assert_eq!(check("workflow: test.json", ""), ["machine.workflow"]);
        assert_eq!(check("runtime: comfyui", ""), ["machine.workflow"]);
        assert_eq!(check("setup: install", "web_ui: {}"), ["web_ui"]);
        assert_eq!(check(&format!("{shared}\n  start: run"), ""), ["machine.start"]);
        assert_eq!(check(&format!("{shared}\n  env: {{COMFY_DIR: /tmp}}"), ""), ["machine.env.COMFY_DIR"]);
        assert_eq!(check(shared, "variants: [{id: one, env: {COMFY_DIR: /tmp}}]"), ["variants[0].env.COMFY_DIR"]);
        for conflict in [
            "name: user, path: private, mode: shared",
            "name: output, path: /content/ComfyUI/output, mode: shared",
            "name: input, path: /content/ComfyUI/input, mode: uploads, kinds: [image]",
            "name: other, path: '${COMFY_DIR}/user/default/workflows', mode: shared",
            "name: other, path: /content/ComfyUI, mode: outputs",
        ] {
            let errors = check(shared, &format!("syncs: [{{{conflict}}}]"));
            assert!(errors.iter().any(|p| p.starts_with("syncs[0]")), "{conflict}: {errors:?}");
        }
        let alias = "syncs: [{name: alias, path: '${ALIAS}', mode: outputs}]";
        assert_eq!(check(&format!("{shared}\n  env: {{ALIAS: /content/ComfyUI/output/gen}}"), alias), ["syncs[0].path"]);
        assert_eq!(check(shared, &format!("{alias}\nvariants: [{{id: one, env: {{ALIAS: /content/ComfyUI/input}}}}]")), ["syncs[0].path"]);
        for path in ["", ".json", "folder/.json", "../a.json", "x/./a.json", "x//a.json", "x\\a.json", "/a.json",
            "C:/a.json", "x\na.json", "a.js", "a?b.json", "a#b.json", "%2e%2e/a.json", "\u{202e}x.json"] {
            assert!(!valid_comfy_workflow(path), "{path}");
        }
        assert!(!valid_comfy_workflow(&format!("{}.json", "a".repeat(196))));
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
