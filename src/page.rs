//! The `page:` section of a plugin's `plugin.yaml` (docs/architecture.md): how the plugin's
//! 创作 page looks. It is read with its types and checked wherever plugin.yaml is
//! checked: install, saving in the editor, startup. `GET /api/plugins` returns it as read, with
//! absent keys null; the browser (the React front end in web/) applies the defaults and draws the page.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::plugins::{self, Manifest};

/// The build file is at most this big.
pub const MAX_BUILD: u64 = 512 * 1024;
/// The build file when `page.build` is not given.
const DEFAULT_BUILD: &str = "build.js";

/// Field and option labels (a mode's label has its own, shorter limit).
const LABEL: usize = 40;
/// Every other text the page shows: hints, help, placeholders, messages, button texts.
const TEXT: usize = 300;
const NOTE: usize = 600;
/// File names and other values written in the spec.
const VALUE: usize = 200;
/// Seeds stay at or below 2^52: exact in a JavaScript number, also after `seed + index`.
const MAX_SEED: f64 = 4_503_599_627_370_496.0;

const COLORS: [&str; 6] = ["coral", "honey", "blue", "pink", "mint", "grape"];
/// The input types (`audio` came with stage 4).
const TYPES: [&str; 12] =
    ["text", "textarea", "number", "toggle", "select", "seed", "count", "size", "images", "audio", "loras", "note"];
/// Reserved for later stages, refused until then.
const LATER_TYPES: [&str; 1] = ["boxes"];
/// The types that hold a value (all but `note`).
const VALUE_TYPES: [&str; 11] =
    ["text", "textarea", "number", "toggle", "select", "seed", "count", "size", "images", "audio", "loras"];
/// The only input types of a chat page (`prompt` is the composer).
const CHAT_TYPES: [&str; 6] = ["text", "textarea", "number", "toggle", "select", "note"];
const FILE_INPUTS: [&str; 2] = ["images", "audio"];
const OUTPUT_TYPES: [&str; 4] = ["image", "audio", "video", "text"];
const IMAGE_ACCEPT: [&str; 4] = ["png", "jpeg", "webp", "gif"];
const AUDIO_ACCEPT: [&str; 7] = ["wav", "mp3", "flac", "ogg", "m4a", "opus", "aac"];
/// Keys of every input type; the others belong to some types only (`type_keys`).
const COMMON_KEYS: [&str; 10] =
    ["id", "type", "label", "help", "section", "group", "modes", "when", "default", "required"];

// ---------- the spec as written ----------

/// The `page:` section. Absent keys are None (null in `GET /api/plugins`); unknown keys are
/// errors of the parser.
#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Page {
    /// How the page talks to the plugin's service: `comfyui`, `openai-chat` or `http`.
    pub runner: Option<String>,
    /// `studio` (default), `chat` (with `openai-chat`) or `simple`.
    pub layout: Option<String>,
    /// The assembly script in the package (default `build.js`).
    pub build: Option<String>,
    pub title: Option<String>,
    pub deploy_hint: Option<String>,
    /// What the plugin's own UI (`web_ui`) is good for: the page says it once, with a button that
    /// opens the UI, until the user closes the note.
    pub web_ui_hint: Option<String>,
    /// `moss-gen`: the page takes over the legacy image page's browser state and old params.
    pub migrate: Option<String>,
    /// A mode with a file input, for pictures pasted or dropped in a mode without one.
    pub paste_mode: Option<String>,
    pub lists: Option<BTreeMap<String, ListSource>>,
    pub modes: Option<Vec<Mode>>,
    pub inputs: Option<Vec<Input>>,
    pub groups: Option<BTreeMap<String, Group>>,
    pub outputs: Option<Vec<Output>>,
    pub actions: Option<Vec<Action>>,
    pub progress: Option<Progress>,
    pub submit: Option<Submit>,
    pub reset: Option<Reset>,
    pub advanced_label: Option<String>,
    /// `layout: chat` only.
    pub chat: Option<ChatSpec>,
    /// `runner: http` only.
    pub http: Option<HttpSpec>,
    /// Stage 1's legacy image page: refused now (kept only so the key reads and gets a clear message).
    pub legacy: Option<String>,
}

/// `page.chat`: texts and limits of the chat page.
#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ChatSpec {
    pub placeholder: Option<String>,
    pub empty: Option<String>,
    pub max_images: Option<u32>,
    pub max_image_mb: Option<u32>,
}

/// `page.http`: how the page reaches files on the plugin's service.
#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct HttpSpec {
    /// A path template with one `{file}`, e.g. `/files/{file}`.
    pub view: Option<String>,
}

/// Where a list comes from; exactly one form is written.
#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ListSource {
    /// A ComfyUI model folder (`GET /api/models/<folder>`).
    pub models: Option<String>,
    /// `Node.input`: the options of a node's input (`GET /api/object_info/<Node>`).
    #[serde(rename = "enum")]
    pub node_input: Option<String>,
    /// A `models` setting of the plugin, with `folder`.
    pub setting: Option<String>,
    pub folder: Option<String>,
    /// Stage 4 (`http` runner): JSON from the service.
    pub get: Option<String>,
    pub pick: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Mode {
    pub id: String,
    pub label: String,
    pub sub: Option<String>,
    pub color: Option<String>,
    pub hint: Option<String>,
    /// Input id -> this mode's default; it wins over the input's own `default`.
    pub defaults: Option<BTreeMap<String, Value>>,
    /// Input id -> changes to that input in this mode.
    #[serde(rename = "override")]
    pub overrides: Option<BTreeMap<String, Override>>,
}

/// What a mode may change about one of its inputs.
#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Override {
    pub label: Option<String>,
    pub placeholder: Option<String>,
    pub help: Option<String>,
    pub required: Option<Value>,
    pub slots: Option<Vec<String>>,
    pub max: Option<f64>,
    pub aspects: Option<Value>,
    pub fit_note: Option<String>,
    pub expand: Option<bool>,
}

/// One field of the form: one struct for every type, `check` refuses keys of other types.
#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Input {
    pub id: Option<String>,
    #[serde(rename = "type")]
    pub kind: String,
    pub label: Option<String>,
    pub help: Option<String>,
    pub section: Option<String>,
    pub group: Option<String>,
    pub modes: Option<Vec<String>>,
    /// Input id -> the value (or values) it must have for this input to show.
    pub when: Option<BTreeMap<String, Value>>,
    pub default: Option<Value>,
    /// `true`, or the message shown when the input is empty.
    pub required: Option<Value>,
    // text, textarea
    pub placeholder: Option<String>,
    pub maxlength: Option<u32>,
    pub pattern: Option<String>,
    pub pattern_message: Option<String>,
    /// text: `default` (an empty value takes the default); loras: the text shown without rows.
    pub empty: Option<String>,
    pub rows: Option<u32>,
    pub prompt: Option<bool>,
    /// A 扩写 button under it: the 设置 tab's outside model, or build.js `expand` on the machine.
    pub expand: Option<bool>,
    /// The select input whose value is the model `expand` uses on the machine: the 扩写 row offers
    /// that model by its name.
    pub expand_model: Option<String>,
    // number (`max` also for seed, count, images, loras)
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    pub display: Option<String>,
    pub digits: Option<u32>,
    pub ends: Option<Vec<String>>,
    // select (`options` also for loras)
    /// A list of values or `{value, label, help}`; or `{list, match, exclude, before_machine}`.
    pub options: Option<Value>,
    pub available: Option<String>,
    pub follow: Option<String>,
    /// File name -> [short name, description].
    pub names: Option<BTreeMap<String, Vec<String>>>,
    pub retired: Option<Vec<String>>,
    pub mark_default: Option<bool>,
    pub keep_unknown: Option<bool>,
    // seed
    pub random_label: Option<String>,
    pub random_help: Option<String>,
    // size
    /// `"w:h"` strings, or `false`.
    pub aspects: Option<Value>,
    /// `{min, max, step}`, or `false`.
    pub custom: Option<Value>,
    pub megapixels: Option<Vec<Megapixel>>,
    pub mp_label: Option<String>,
    pub fit_note: Option<String>,
    pub snap: Option<u32>,
    pub max_side: Option<u32>,
    // images, audio
    pub accept: Option<Vec<String>>,
    pub max_mb: Option<f64>,
    pub slots: Option<Vec<String>>,
    pub library: Option<bool>,
    // audio
    pub record: Option<bool>,
    pub max_seconds: Option<u32>,
    // loras
    pub strength: Option<Strength>,
    pub info: Option<String>,
    pub triggers: Option<Triggers>,
    pub empty_none: Option<String>,
    // note
    pub text: Option<String>,
    // boxes (a later stage)
    pub canvas: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Megapixel {
    pub value: f64,
    pub label: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Strength {
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    pub default: Option<f64>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Triggers {
    /// The textarea a clicked word goes into.
    pub into: Option<String>,
    pub title: Option<String>,
    /// How words are displayed; the word itself is what gets inserted.
    pub show: Option<Vec<Show>>,
    /// Words matching this (a LoRA's style tags) go together at the start of the prompt's first line, ", "
    /// between them; 扩写 keeps them and expands the rest. Other words go where the user was typing.
    pub lead: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Show {
    #[serde(rename = "match")]
    pub pattern: String,
    #[serde(rename = "as")]
    pub replace: String,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Group {
    pub columns: Option<u32>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Output {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub label: Option<String>,
    /// Files wait under `gen/new/` for the user's verdict.
    pub pending: Option<bool>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Action {
    #[serde(rename = "do")]
    pub act: String,
    pub label: String,
    pub mode: Option<String>,
    pub input: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Progress {
    /// Node type -> the step shown while such a node runs.
    pub stages: Option<BTreeMap<String, String>>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Submit {
    pub label: Option<String>,
    /// The text for a count above one; `{n}` is the count.
    pub many: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Reset {
    pub label: Option<String>,
    /// Inputs the button leaves alone.
    pub keep: Option<Vec<String>>,
}

/// Options read from a list (the dynamic form of `options`).
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ListOptions {
    list: Option<String>,
    #[serde(rename = "match")]
    pattern: Option<String>,
    exclude: Option<Vec<String>>,
    before_machine: Option<BeforeMachine>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BeforeMachine {
    setting: String,
    folder: String,
}

/// One option written in plugin.yaml.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StaticOption {
    value: String,
    label: Option<String>,
    help: Option<String>,
}

/// Read `page:` from a plugin.yaml with its types. Errors carry their YAML path and line, like
/// the parser's errors for the rest of the file.
pub fn parse(text: &str) -> Result<Option<Page>, serde_yaml::Error> {
    // only `page:`; plugins::Manifest reads the other keys
    #[derive(Deserialize)]
    struct Doc {
        #[serde(default)]
        page: Option<Page>,
    }
    serde_yaml::from_str::<Doc>(text).map(|d| d.page)
}

/// The build file of a generated page; a refused legacy page has none, and neither has a chat
/// page without a `build` key.
pub fn build_file(p: &Page) -> Option<&str> {
    if p.legacy.is_some() {
        return None;
    }
    if is_chat(p) && p.build.is_none() {
        return None;
    }
    Some(p.build.as_deref().unwrap_or(DEFAULT_BUILD))
}

/// `layout: chat`, written or implied by `runner: openai-chat`.
fn is_chat(p: &Page) -> bool {
    match p.layout.as_deref() {
        Some(l) => l == "chat",
        None => p.runner.as_deref() == Some("openai-chat"),
    }
}

// ---------- checks ----------

/// Problems found, as (YAML path, message).
#[derive(Default)]
struct Out(Vec<(String, String)>);

impl Out {
    fn err(&mut self, path: impl Into<String>, msg: impl Into<String>) {
        self.0.push((path.into(), msg.into()));
    }
}

/// What the checks of the parts look up.
struct Ctx<'a> {
    m: &'a Manifest,
    modes: HashSet<&'a str>,
    lists: HashSet<&'a str>,
    /// Inputs that hold a value, by id (the first one of an id).
    inputs: HashMap<&'a str, &'a Input>,
    /// `layout: chat`.
    chat: bool,
}

/// The checks that need only plugin.yaml; the build file is checked where the package's files
/// are known (plugins.rs). Returns (YAML path, message) pairs, paths from the top of the file.
pub fn check(p: &Page, m: &Manifest) -> Vec<(String, String)> {
    let mut c = Out::default();
    if p.legacy.is_some() {
        // the stage-1 page is gone (static/gen.js was removed); it is read only to give this message
        c.err("page.legacy", "旧版页面（legacy）已不再支持：请在「插件」页更新到内置版本，或改成新的 page 描述");
        return c.0;
    }
    check_top(&mut c, p, m);

    let chat = is_chat(p);
    let http = p.runner.as_deref() == Some("http");
    let mut x = Ctx { m, modes: HashSet::new(), lists: HashSet::new(), inputs: HashMap::new(), chat };
    for (name, src) in p.lists.iter().flatten() {
        let path = sub("page.lists", name);
        if !valid_list_name(name) {
            c.err(&path, format!("列表名「{name}」只能用字母、数字、_ 和 -，以字母开头，最多 40 个字符"));
        }
        check_source(&mut c, m, &path, src, http);
        x.lists.insert(name.as_str());
    }

    let modes = p.modes.as_deref().unwrap_or_default();
    if chat {
        if modes.len() > 1 {
            c.err("page.modes", "对话页只能有一个方式");
        }
    } else if p.modes.is_none() {
        c.err("page", "缺少必填的键「modes」");
    } else if modes.is_empty() {
        c.err("page.modes", "至少要有一个生成方式");
    }
    for (i, md) in modes.iter().enumerate() {
        let path = format!("page.modes[{i}]");
        if !plugins::valid_short(&md.id) {
            c.err(format!("{path}.id"), "方式 id 只能用小写字母、数字、- 和 _，以字母或数字开头，最多 32 个字符");
        } else if !x.modes.insert(md.id.as_str()) {
            c.err(format!("{path}.id"), format!("方式 id「{}」重复了", md.id));
        }
        field(&mut c, &format!("{path}.label"), &md.label, 12, false);
        opt(&mut c, &format!("{path}.sub"), md.sub.as_deref(), 20, true);
        opt(&mut c, &format!("{path}.hint"), md.hint.as_deref(), TEXT, true);
        if md.color.as_deref().is_some_and(|col| !COLORS.contains(&col)) {
            c.err(format!("{path}.color"), format!("color 只能是 {}", COLORS.join("、")));
        }
    }

    let inputs = p.inputs.as_deref().unwrap_or_default();
    if p.inputs.is_none() && !chat {
        c.err("page", "缺少必填的键「inputs」");
    }
    for (i, inp) in inputs.iter().enumerate() {
        let path = format!("page.inputs[{i}]");
        let note = inp.kind == "note";
        match inp.id.as_deref() {
            None if note => {}
            None => c.err(&path, "输入项要有 id（只有 note 可以不写）"),
            Some(id) if !valid_input_id(id) => {
                c.err(format!("{path}.id"), "输入项 id 只能用字母、数字和 _，以字母开头，最多 40 个字符")
            }
            Some(_) if note => {}
            Some(id) if x.inputs.contains_key(id) => c.err(format!("{path}.id"), format!("输入项 id「{id}」重复了")),
            Some(id) => {
                x.inputs.insert(id, inp);
            }
        }
    }
    let mut prompt_seen = false;
    for (i, inp) in inputs.iter().enumerate() {
        let path = format!("page.inputs[{i}]");
        check_input(&mut c, &x, &path, inp);
        if inp.prompt == Some(true) {
            if chat {
                c.err(format!("{path}.prompt"), "对话页的输入框是自带的，参数里不能写 prompt: true");
            } else if prompt_seen {
                c.err(format!("{path}.prompt"), "只能有一个输入项写 prompt: true");
            }
            prompt_seen = true;
        }
    }

    for (i, md) in modes.iter().enumerate() {
        let path = format!("page.modes[{i}]");
        for (k, v) in md.defaults.iter().flatten() {
            let at = sub(&format!("{path}.defaults"), k);
            match x.inputs.get(k.as_str()) {
                None => c.err(&at, format!("defaults 里的「{k}」不是输入项")),
                Some(inp) if !in_mode(inp, &md.id) => {
                    c.err(&at, format!("「{k}」不在方式「{}」里（看它的 modes）", md.id))
                }
                Some(inp) => check_value(&mut c, &at, inp, v),
            }
        }
        for (k, ov) in md.overrides.iter().flatten() {
            let at = sub(&format!("{path}.override"), k);
            match x.inputs.get(k.as_str()) {
                None => c.err(&at, format!("override 里的「{k}」不是输入项")),
                Some(inp) if !in_mode(inp, &md.id) => {
                    c.err(&at, format!("「{k}」不在方式「{}」里（看它的 modes）", md.id))
                }
                Some(inp) => check_override(&mut c, &at, inp, ov),
            }
        }
    }

    for (name, g) in p.groups.iter().flatten() {
        let path = sub("page.groups", name);
        if !ok_text(name, LABEL) {
            c.err(&path, format!("分组名「{name}」不能为空、不能有控制字符，最多 {LABEL} 个字符"));
        }
        if g.columns.is_some_and(|n| !(1..=6).contains(&n)) {
            c.err(format!("{path}.columns"), "columns 要在 1～6 之间");
        }
    }

    let outputs = p.outputs.as_deref().unwrap_or_default();
    if chat {
        if p.outputs.is_some() && !(outputs.len() == 1 && outputs[0].kind == "text") {
            c.err("page.outputs", "对话页的输出只能是一个 text");
        }
    } else if p.outputs.is_none() {
        c.err("page", "缺少必填的键「outputs」");
    } else if outputs.is_empty() {
        c.err("page.outputs", "至少要有一个输出");
    }
    let mut output_ids = HashSet::new();
    for (i, o) in outputs.iter().enumerate() {
        let path = format!("page.outputs[{i}]");
        if !plugins::valid_short(&o.id) {
            c.err(format!("{path}.id"), "输出 id 只能用小写字母、数字、- 和 _，以字母或数字开头，最多 32 个字符");
        } else if !output_ids.insert(o.id.as_str()) {
            c.err(format!("{path}.id"), format!("输出 id「{}」重复了", o.id));
        }
        if !OUTPUT_TYPES.contains(&o.kind.as_str()) {
            c.err(format!("{path}.type"), format!("type 只能是 {}", OUTPUT_TYPES.join("、")));
        } else if o.kind == "text" && o.pending.is_some() {
            c.err(format!("{path}.pending"), "pending 只用于文件输出（image、audio、video）");
        }
        opt(&mut c, &format!("{path}.label"), o.label.as_deref(), TEXT, false);
    }

    for (i, a) in p.actions.iter().flatten().enumerate() {
        check_action(&mut c, &x, &format!("page.actions[{i}]"), a);
    }
    if let Some(pm) = p.paste_mode.as_deref() {
        if !x.modes.contains(pm) {
            c.err("page.paste_mode", format!("没有生成方式「{pm}」"));
        } else if !inputs.iter().any(|i| is_file(i) && in_mode(i, pm)) {
            c.err("page.paste_mode", format!("方式「{pm}」里没有图片输入项，粘贴的图片放不进去"));
        }
    }
    if let Some(r) = &p.reset {
        opt(&mut c, "page.reset.label", r.label.as_deref(), TEXT, false);
        for (j, k) in r.keep.iter().flatten().enumerate() {
            if !x.inputs.contains_key(k.as_str()) {
                c.err(format!("page.reset.keep[{j}]"), format!("「{k}」不是输入项"));
            }
        }
    }
    if let Some(s) = &p.submit {
        opt(&mut c, "page.submit.label", s.label.as_deref(), TEXT, false);
        opt(&mut c, "page.submit.many", s.many.as_deref(), TEXT, false);
    }
    for (node, label) in p.progress.iter().flat_map(|g| g.stages.iter().flatten()) {
        let path = sub("page.progress.stages", node);
        if !ok_text(node, VALUE) {
            c.err(&path, format!("节点类型「{node}」不能为空、不能有控制字符"));
        }
        field(&mut c, &path, label, TEXT, false);
    }
    c.0
}

/// The keys of the page itself.
fn check_top(c: &mut Out, p: &Page, m: &Manifest) {
    check_runner(c, p, m);
    check_layout(c, p);
    check_chat_keys(c, p);
    check_http_keys(c, p);
    if let Some(b) = p.build.as_deref() {
        if let Err(e) = plugins::check_rel_path(b) {
            c.err("page.build", e);
        } else if !b.ends_with(".js") {
            c.err("page.build", "build 要是一个 .js 文件");
        }
    }
    opt(c, "page.title", p.title.as_deref(), TEXT, false);
    opt(c, "page.deploy_hint", p.deploy_hint.as_deref(), TEXT, true);
    opt(c, "page.web_ui_hint", p.web_ui_hint.as_deref(), TEXT, true);
    opt(c, "page.advanced_label", p.advanced_label.as_deref(), TEXT, false);
    if p.migrate.as_deref().is_some_and(|mg| mg != "moss-gen") {
        c.err("page.migrate", "migrate 只能是 moss-gen");
    }
}

fn check_runner(c: &mut Out, p: &Page, m: &Manifest) {
    match p.runner.as_deref() {
        None => c.err("page", "缺少必填的键「runner」（comfyui、http 或 openai-chat）"),
        Some("comfyui") => {}
        Some("openai-chat") => {
            if !m.api.as_ref().is_some_and(|a| a.kind == "openai-chat") {
                c.err("page.runner", "runner: openai-chat 要和 api: {kind: openai-chat} 一起写");
            }
        }
        Some("http") => {
            if m.machine.start.is_none() {
                c.err("page.runner", "runner: http 要有 machine.start（页面要和服务说话）");
            }
        }
        Some(r) => c.err("page.runner", format!("runner「{r}」不认识：只能是 comfyui、http 或 openai-chat")),
    }
}

/// `layout` with the runner it goes with.
fn check_layout(c: &mut Out, p: &Page) {
    let msg = match (p.layout.as_deref(), p.runner.as_deref()) {
        (Some("studio"), Some("openai-chat")) => "runner: openai-chat 只能用 layout: chat".to_string(),
        (Some("simple"), Some("openai-chat")) => "layout: simple 不能和 runner: openai-chat 一起用".to_string(),
        (Some("chat"), Some("http")) => "runner: http 只能用 layout: studio 或 simple".to_string(),
        (Some("chat"), Some(r)) if r != "openai-chat" => "layout: chat 要和 runner: openai-chat 一起用".to_string(),
        (Some(l), _) if !matches!(l, "studio" | "chat" | "simple") => {
            format!("layout「{l}」不认识：只能是 studio、chat 或 simple")
        }
        _ => return,
    };
    c.err("page.layout", msg);
}

/// `page.chat`, and the keys a chat page does not use.
fn check_chat_keys(c: &mut Out, p: &Page) {
    if let Some(ch) = &p.chat {
        if !is_chat(p) {
            c.err("page.chat", "chat 只用于 layout: chat");
        }
        opt(c, "page.chat.placeholder", ch.placeholder.as_deref(), TEXT, false);
        opt(c, "page.chat.empty", ch.empty.as_deref(), TEXT, false);
        if ch.max_images.is_some_and(|n| !(1..=16).contains(&n)) {
            c.err("page.chat.max_images", "max_images 要在 1～16 之间");
        }
        if ch.max_image_mb.is_some_and(|n| !(1..=50).contains(&n)) {
            c.err("page.chat.max_image_mb", "max_image_mb 要在 1～50 之间");
        }
    }
    if !is_chat(p) {
        return;
    }
    let refused = [
        ("lists", p.lists.is_some()),
        ("paste_mode", p.paste_mode.is_some()),
        ("progress", p.progress.is_some()),
        ("migrate", p.migrate.is_some()),
        ("submit", p.submit.is_some()),
    ];
    for (key, set) in refused {
        if set {
            c.err(format!("page.{key}"), format!("对话页不用 {key}"));
        }
    }
}

/// `page.http`: only with `runner: http`, and its `view` template.
fn check_http_keys(c: &mut Out, p: &Page) {
    let Some(h) = &p.http else { return };
    if p.runner.as_deref() != Some("http") {
        c.err("page.http", "http 只用于 runner: http");
    }
    if h.view.as_deref().is_some_and(|v| !valid_view(v)) {
        c.err("page.http.view", "http.view 要以 / 开头，并且有一个 {file}");
    }
}

/// `/files/{file}`: a path with one `{file}`, no `..`, no spaces.
fn valid_view(v: &str) -> bool {
    v.starts_with('/')
        && v.chars().count() <= VALUE
        && !v.contains("..")
        && v.matches("{file}").count() == 1
        && !v.chars().any(|ch| ch.is_control() || ch.is_whitespace())
}

/// A list's source: `{models}`, `{enum}`, `{setting, folder}`, or `{get, pick}` with `runner: http`.
fn check_source(c: &mut Out, m: &Manifest, path: &str, s: &ListSource, http: bool) {
    if (s.get.is_some() || s.pick.is_some()) && !http {
        c.err(path, "列表 {get, pick} 只用于 runner: http");
        return;
    }
    let forms = [s.models.is_some(), s.node_input.is_some(), s.setting.is_some(), s.get.is_some()];
    if forms.iter().filter(|f| **f).count() != 1 {
        let shape = if http {
            "列表要写成 {models: 文件夹}、{enum: 节点类型.输入名}、{setting: 设置 id, folder: 文件夹} 或 {get: 服务上的路径} 中的一种"
        } else {
            "列表要写成 {models: 文件夹}、{enum: 节点类型.输入名} 或 {setting: 设置 id, folder: 文件夹} 中的一种"
        };
        c.err(path, shape);
        return;
    }
    check_service_list(c, path, s);
    if let Some(f) = s.models.as_deref() {
        if !plain_folder(f) {
            c.err(format!("{path}.models"), format!("「{f}」不是文件夹名：只写 ComfyUI 的模型文件夹名，例如 loras"));
        }
    }
    if let Some(e) = s.node_input.as_deref() {
        if !node_input(e) {
            c.err(format!("{path}.enum"), format!("「{e}」要写成「节点类型.输入名」，例如 KSampler.sampler_name"));
        }
    }
    match (s.setting.as_deref(), s.folder.as_deref()) {
        (Some(id), folder) => check_setting_folder(c, m, path, id, folder),
        (None, Some(_)) => c.err(format!("{path}.folder"), "folder 要和 setting 一起写"),
        (None, None) => {}
    }
}

/// `{get, pick}`: a path on the plugin's service, and the key to read from its JSON.
fn check_service_list(c: &mut Out, path: &str, s: &ListSource) {
    match (s.get.as_deref(), s.pick.as_deref()) {
        (Some(g), pick) => {
            if !valid_service_path(g) {
                c.err(format!("{path}.get"), "get 要是服务上的路径，以 / 开头");
            }
            if pick.is_some_and(|k| !valid_pick(k)) {
                c.err(format!("{path}.pick"), "pick 只能用字母、数字和 _，以字母或 _ 开头，最多 40 个字符");
            }
        }
        (None, Some(_)) => c.err(format!("{path}.pick"), "pick 要和 get 一起写"),
        (None, None) => {}
    }
}

/// A path on the service: starts with one `/`, no `..`, no scheme or host, no spaces.
fn valid_service_path(g: &str) -> bool {
    g.starts_with('/')
        && !g.starts_with("//")
        && g.chars().count() <= VALUE
        && !g.contains("..")
        && !g.contains("://")
        && !g.contains('\\')
        && !g.chars().any(|ch| ch.is_control() || ch.is_whitespace())
}

/// `[A-Za-z_][A-Za-z0-9_]{0,39}`
fn valid_pick(s: &str) -> bool {
    let b = s.as_bytes();
    (1..=40).contains(&b.len())
        && (b[0].is_ascii_alphabetic() || b[0] == b'_')
        && b.iter().all(|ch| ch.is_ascii_alphanumeric() || *ch == b'_')
}

/// `setting` names a `models` setting of the plugin, and `folder` one of its folders.
fn check_setting_folder(c: &mut Out, m: &Manifest, path: &str, setting: &str, folder: Option<&str>) {
    let Some(s) = m.settings.iter().find(|s| s.id == setting && s.kind == "models") else {
        c.err(format!("{path}.setting"), format!("没有 models 类型的设置「{setting}」"));
        return;
    };
    let folders: Vec<String> = s.folder_list().into_iter().map(|f| f.0).collect();
    match folder {
        None => c.err(path, "要写 folder：这个设置里的哪个文件夹"),
        Some(f) if !folders.iter().any(|x| x == f) => c.err(
            format!("{path}.folder"),
            format!("设置「{setting}」没有文件夹「{f}」（可选：{}）", folders.join("、")),
        ),
        Some(_) => {}
    }
}

fn check_input(c: &mut Out, x: &Ctx, path: &str, inp: &Input) {
    let kind = inp.kind.as_str();
    let at = |k: &str| format!("{path}.{k}");
    if LATER_TYPES.contains(&kind) {
        c.err(at("type"), format!("{kind} 类型要到以后的阶段才支持"));
        return;
    }
    if !TYPES.contains(&kind) {
        c.err(at("type"), format!("type 只能是 {}", TYPES.join("、")));
        return;
    }
    if x.chat && !CHAT_TYPES.contains(&kind) {
        c.err(at("type"), "对话页的参数只能用 text、textarea、number、toggle、select 和 note");
    }
    for key in set_keys(inp) {
        if COMMON_KEYS.contains(&key.as_str()) || type_keys(kind).contains(&key.as_str()) {
            continue;
        }
        let mut owners = types_with(&key, &TYPES);
        if owners.is_empty() {
            owners = types_with(&key, &LATER_TYPES);
        }
        c.err(format!("{path}.{key}"), format!("{key} 只用于 {} 类型", owners.join("、")));
    }
    opt(c, &at("label"), inp.label.as_deref(), LABEL, false);
    opt(c, &at("help"), inp.help.as_deref(), TEXT, true);
    if inp.section.as_deref().is_some_and(|s| s != "basic" && s != "advanced") {
        c.err(at("section"), "section 只能是 basic 或 advanced");
    }
    opt(c, &at("group"), inp.group.as_deref(), LABEL, false);
    if let Some(ms) = &inp.modes {
        if ms.is_empty() {
            c.err(at("modes"), "modes 不能是空的（每个方式都有就删掉这一行）");
        }
        let mut seen = HashSet::new();
        for (j, md) in ms.iter().enumerate() {
            if !x.modes.contains(md.as_str()) {
                c.err(format!("{path}.modes[{j}]"), format!("没有生成方式「{md}」"));
            } else if !seen.insert(md.as_str()) {
                c.err(format!("{path}.modes[{j}]"), format!("方式「{md}」重复了"));
            }
        }
    }
    if let Some(w) = &inp.when {
        check_when(c, x, &at("when"), inp, w);
    }
    if kind == "note" {
        if inp.default.is_some() {
            c.err(at("default"), "说明文字（note）没有值，不写 default");
        }
        if inp.required.is_some() {
            c.err(at("required"), "说明文字（note）没有值，不写 required");
        }
        match inp.text.as_deref() {
            Some(t) => field(c, &at("text"), t, NOTE, false),
            None => c.err(path, "note 要写 text（显示的说明文字）"),
        }
        return;
    }
    if let Some(r) = &inp.required {
        check_required(c, &at("required"), r);
    }
    if let Some(d) = &inp.default {
        check_value(c, &at("default"), inp, d);
    }
    match kind {
        "text" => {
            opt(c, &at("placeholder"), inp.placeholder.as_deref(), TEXT, true);
            check_maxlength(c, &at("maxlength"), inp.maxlength);
            opt(c, &at("pattern"), inp.pattern.as_deref(), TEXT, false);
            opt(c, &at("pattern_message"), inp.pattern_message.as_deref(), TEXT, false);
            if inp.pattern_message.is_some() && inp.pattern.is_none() {
                c.err(at("pattern_message"), "pattern_message 要和 pattern 一起写");
            }
            if inp.empty.as_deref().is_some_and(|e| e != "default") {
                c.err(at("empty"), "empty 只能写 default（空着时用默认值）");
            }
        }
        "textarea" => {
            opt(c, &at("placeholder"), inp.placeholder.as_deref(), TEXT, true);
            check_maxlength(c, &at("maxlength"), inp.maxlength);
            if inp.rows.is_some_and(|n| !(1..=20).contains(&n)) {
                c.err(at("rows"), "rows 要在 1～20 之间");
            }
            if let Some(model) = inp.expand_model.as_deref() {
                if inp.expand != Some(true) {
                    c.err(at("expand_model"), "expand_model 要和 expand: true 一起写");
                } else if !x.inputs.get(model).is_some_and(|i| i.kind == "select") {
                    c.err(at("expand_model"), format!("「{model}」不是 select 输入项"));
                }
            }
        }
        "number" => {
            if let (Some(lo), Some(hi)) = (inp.min, inp.max) {
                if lo > hi {
                    c.err(at("min"), "min 不能大于 max");
                }
            }
            if inp.step.is_some_and(|s| s <= 0.0) {
                c.err(at("step"), "step 要大于 0");
            }
            if inp.display.as_deref().is_some_and(|d| d != "field" && d != "slider") {
                c.err(at("display"), "display 只能是 field 或 slider");
            }
            if let Some(ends) = &inp.ends {
                if ends.len() != 2 {
                    c.err(at("ends"), "ends 要写两项：[左端的字, 右端的字]");
                }
                for (j, t) in ends.iter().enumerate() {
                    field(c, &format!("{path}.ends[{j}]"), t, TEXT, true);
                }
            }
        }
        "select" => check_select(c, x, path, inp),
        "seed" => {
            if let Some(mx) = inp.max {
                check_max(c, &at("max"), "seed", mx, None);
            }
            opt(c, &at("random_label"), inp.random_label.as_deref(), TEXT, false);
            opt(c, &at("random_help"), inp.random_help.as_deref(), TEXT, true);
        }
        "count" => {
            if let Some(mx) = inp.max {
                check_max(c, &at("max"), "count", mx, None);
            }
        }
        "size" => check_size(c, path, inp),
        "images" | "audio" => check_files(c, path, inp),
        "loras" => check_loras(c, x, path, inp),
        _ => {}
    }
}

fn check_maxlength(c: &mut Out, path: &str, n: Option<u32>) {
    if n.is_some_and(|n| !(1..=100_000).contains(&n)) {
        c.err(path, "maxlength 要在 1～100000 之间");
    }
}

/// `when`: each key names another input that holds a plain value, and each value (or list of
/// values) has that input's type.
fn check_when(c: &mut Out, x: &Ctx, path: &str, inp: &Input, w: &BTreeMap<String, Value>) {
    for (k, v) in w {
        let at = sub(path, k);
        let Some(other) = x.inputs.get(k.as_str()) else {
            c.err(&at, format!("when 里的「{k}」不是输入项"));
            continue;
        };
        if inp.id.as_deref() == Some(k.as_str()) {
            c.err(&at, "when 不能按自己的值判断");
            continue;
        }
        let kind = other.kind.as_str();
        let want = match kind {
            "toggle" => "要是 true 或 false",
            "number" | "count" => "要是数字",
            "text" | "textarea" | "select" => "要是文字",
            _ => {
                c.err(&at, format!("when 不能按「{k}」（{kind} 类型）判断：只能按开关、数字、文字或选项"));
                continue;
            }
        };
        let fits = |val: &Value| match kind {
            "toggle" => val.is_boolean(),
            "number" | "count" => val.is_number(),
            _ => val.is_string(),
        };
        let values: Vec<&Value> = match v {
            Value::Array(a) => a.iter().collect(),
            one => vec![one],
        };
        if values.is_empty() {
            c.err(&at, "取值列表不能是空的");
        } else if !values.into_iter().all(fits) {
            c.err(&at, format!("「{k}」的值{want}"));
        }
    }
}

/// `required`: `true`/`false`, or the message shown when the input is empty.
fn check_required(c: &mut Out, path: &str, r: &Value) {
    match r {
        Value::Bool(_) => {}
        Value::String(s) => field(c, path, s, TEXT, true),
        _ => c.err(path, "required 要写 true，或者没填时显示的提示"),
    }
}

/// A value given for an input (its `default`, or a mode's `defaults`) fits the input.
fn check_value(c: &mut Out, path: &str, inp: &Input, v: &Value) {
    match inp.kind.as_str() {
        "text" | "textarea" => {
            if !v.is_string() {
                c.err(path, "要是文字");
            }
        }
        "toggle" => {
            if !v.is_boolean() {
                c.err(path, "要是 true 或 false");
            }
        }
        "number" => {
            if !v.as_f64().is_some_and(|n| in_range(n, inp.min, inp.max)) {
                c.err(path, range_msg(inp.min, inp.max));
            }
        }
        "count" => {
            let max = inp.max.unwrap_or(8.0);
            if !v.as_f64().is_some_and(|n| n.fract() == 0.0 && (1.0..=max).contains(&n)) {
                c.err(path, format!("要是 1～{} 的整数", num(max)));
            }
        }
        "select" => match v.as_str() {
            None => c.err(path, "要是文字（选项的值）"),
            Some(s) => {
                let offered = static_values(inp);
                let follows = s.is_empty() && inp.follow.is_some();
                if offered.is_some_and(|vals| !vals.iter().any(|o| o == s)) && !follows {
                    c.err(path, format!("「{s}」不在 options 里"));
                }
            }
        },
        "seed" => {
            let Some(o) = object(c, path, v, &["value", "random"], "{value: 数字, random: true 或 false}") else {
                return;
            };
            let max = inp.max.unwrap_or(MAX_SEED);
            let bad_value =
                o.get("value").is_some_and(|n| !n.as_f64().is_some_and(|f| f.fract() == 0.0 && (0.0..=max).contains(&f)));
            if bad_value {
                c.err(path, format!("value 要是 0～{} 的整数", num(max)));
            }
            if o.get("random").is_some_and(|r| !r.is_boolean()) {
                c.err(path, "random 要是 true 或 false");
            }
        }
        "size" => check_size_value(c, path, inp, v),
        "images" | "audio" => check_list_value(c, path, v, &["name"]),
        "loras" => check_list_value(c, path, v, &["name", "strength"]),
        _ => {}
    }
}

/// A size value: `{aspect, mp, width, height}`, with an offered aspect and megapixel value.
fn check_size_value(c: &mut Out, path: &str, inp: &Input, v: &Value) {
    let Some(o) = object(c, path, v, &["aspect", "mp", "width", "height"], "{aspect, mp, width, height}") else {
        return;
    };
    match o.get("aspect").map(Value::as_str) {
        None => {}
        Some(None) => c.err(path, "aspect 要是文字，例如 \"1:1\"；自定义尺寸写 \"custom\""),
        Some(Some("custom")) => {
            if matches!(inp.custom, Some(Value::Bool(false))) {
                c.err(path, "custom: false 时不能默认用自定义尺寸");
            }
        }
        Some(Some(a)) => {
            if let Some(list) = inp.aspects.as_ref().and_then(Value::as_array) {
                if !list.iter().any(|x| x.as_str() == Some(a)) {
                    c.err(path, format!("aspect「{a}」不在 aspects 里"));
                }
            }
        }
    }
    if let Some(mp) = o.get("mp") {
        match (mp.as_f64(), &inp.megapixels) {
            (None, _) => c.err(path, "mp 要是数字"),
            (Some(n), Some(list)) if !list.iter().any(|x| x.value == n) => {
                c.err(path, format!("mp {} 不在 megapixels 里", num(n)))
            }
            _ => {}
        }
    }
    for k in ["width", "height"] {
        if o.get(k).is_some_and(|w| !w.as_f64().is_some_and(|n| n > 0.0)) {
            c.err(path, format!("{k} 要是大于 0 的数字"));
        }
    }
}

/// A list of `{name, …}` (the value of an images or loras input).
fn check_list_value(c: &mut Out, path: &str, v: &Value, keys: &[&str]) {
    let shape = format!("{{{}}}", keys.join(", "));
    let Some(items) = v.as_array() else {
        c.err(path, format!("要写成列表：[{shape}, …]"));
        return;
    };
    for it in items {
        let Some(o) = object(c, path, it, keys, &shape) else { continue };
        if !o.get("name").is_some_and(Value::is_string) {
            c.err(path, "每一项要有 name（文件名）");
        }
        if o.get("strength").is_some_and(|s| !s.is_number()) {
            c.err(path, "strength 要是数字");
        }
    }
}

/// `v` as a mapping with only these keys; anything else is reported at `path`.
fn object<'v>(c: &mut Out, path: &str, v: &'v Value, keys: &[&str], shape: &str) -> Option<&'v Map<String, Value>> {
    let Some(o) = v.as_object() else {
        c.err(path, format!("要写成 {shape}"));
        return None;
    };
    for k in o.keys() {
        if !keys.contains(&k.as_str()) {
            c.err(path, format!("不认识的键「{k}」（可用的键：{}）", keys.join("、")));
        }
    }
    Some(o)
}

fn check_select(c: &mut Out, x: &Ctx, path: &str, inp: &Input) {
    let at = |k: &str| format!("{path}.{k}");
    match &inp.options {
        Some(o) => check_options(c, x, &at("options"), o, true),
        None => c.err(path, "select 类型要有 options"),
    }
    if let Some(a) = inp.available.as_deref() {
        if !x.lists.contains(a) {
            c.err(at("available"), format!("没有列表「{a}」（要在 page.lists 里写）"));
        } else if !inp.options.as_ref().is_some_and(Value::is_array) {
            c.err(at("available"), "available 只用于写死的选项（options 是列表时）");
        }
    }
    if let Some(f) = inp.follow.as_deref() {
        field(c, &at("follow"), f, VALUE, false);
        check_refs(c, x.m, &at("follow"), f);
    }
    for (file, v) in inp.names.iter().flatten() {
        let ok = ok_text(file, VALUE)
            && match v.as_slice() {
                [short] => ok_text(short, LABEL),
                [short, desc] => ok_text(short, LABEL) && (desc.is_empty() || ok_text(desc, TEXT)),
                _ => false,
            };
        if !ok {
            c.err(
                at("names"),
                format!("「{file}」要写成 [显示的名字, 一句说明]：名字最多 {LABEL} 个字符，说明最多 {TEXT} 个字符"),
            );
        }
    }
    for (j, r) in inp.retired.iter().flatten().enumerate() {
        field(c, &format!("{path}.retired[{j}]"), r, VALUE, false);
    }
}

/// `options`: values written in plugin.yaml (a list of values or `{value, label, help}`) where
/// `static_ok`, or options read from a list (`{list, match, exclude, before_machine}`).
fn check_options(c: &mut Out, x: &Ctx, path: &str, v: &Value, static_ok: bool) {
    match v {
        Value::Array(items) if static_ok => {
            if items.is_empty() {
                c.err(path, "options 不能是空的");
            }
            let mut seen = HashSet::new();
            for (j, it) in items.iter().enumerate() {
                let at = format!("{path}[{j}]");
                match static_option(it) {
                    Ok(o) => {
                        field(c, &format!("{at}.value"), &o.value, VALUE, true);
                        if !seen.insert(o.value.clone()) {
                            c.err(&at, format!("选项「{}」重复了", o.value));
                        }
                        opt(c, &format!("{at}.label"), o.label.as_deref(), LABEL, false);
                        opt(c, &format!("{at}.help"), o.help.as_deref(), TEXT, true);
                    }
                    Err(e) => c.err(&at, e),
                }
            }
        }
        Value::Object(_) => match serde_json::from_value::<ListOptions>(v.clone()) {
            Ok(o) => check_list_options(c, x, path, &o),
            Err(e) => c.err(path, plugins::translate(&e.to_string())),
        },
        _ if static_ok => c.err(path, "options 要写成选项的列表，或者 {list: 列表名, …}"),
        _ => c.err(path, "options 要写成 {list: 列表名, exclude: […], before_machine: {…}}"),
    }
}

fn static_option(v: &Value) -> Result<StaticOption, String> {
    match v {
        Value::String(s) => Ok(StaticOption { value: s.clone(), label: None, help: None }),
        Value::Object(_) => serde_json::from_value(v.clone()).map_err(|e| plugins::translate(&e.to_string())),
        _ => Err("选项要写成文字，或者 {value, label, help}（数字要加引号）".to_string()),
    }
}

/// The values of a select's options written in plugin.yaml; None for options read from a list.
fn static_values(inp: &Input) -> Option<Vec<String>> {
    let items = inp.options.as_ref()?.as_array()?;
    Some(items.iter().filter_map(|it| static_option(it).ok()).map(|o| o.value).collect())
}

fn check_list_options(c: &mut Out, x: &Ctx, path: &str, o: &ListOptions) {
    match o.list.as_deref() {
        None => c.err(path, "要写 list：page.lists 里的列表名"),
        Some(l) if !x.lists.contains(l) => {
            c.err(format!("{path}.list"), format!("没有列表「{l}」（要在 page.lists 里写）"))
        }
        Some(_) => {}
    }
    if let Some(p) = o.pattern.as_deref() {
        check_regex(c, &format!("{path}.match"), p);
    }
    for (j, e) in o.exclude.iter().flatten().enumerate() {
        let at = format!("{path}.exclude[{j}]");
        field(c, &at, e, VALUE, false);
        check_refs(c, x.m, &at, e);
    }
    if let Some(b) = &o.before_machine {
        check_setting_folder(c, x.m, &format!("{path}.before_machine"), &b.setting, Some(b.folder.as_str()));
    }
}

/// A pattern for the browser, checked with the `regex` crate: what it cannot read (look-around,
/// back-references) is refused, so every pattern means the same on every browser.
fn check_regex(c: &mut Out, path: &str, pattern: &str) {
    if pattern.is_empty() {
        c.err(path, "正则表达式不能为空");
    } else if regex::Regex::new(pattern).is_err() {
        c.err(path, format!("正则表达式「{pattern}」用不了：请用简单一点的写法（不支持向前、向后查找和反向引用）"));
    }
}

/// `${NAME}` references: each NAME is set in machine.env, or in every variant's env.
fn check_refs(c: &mut Out, m: &Manifest, path: &str, v: &str) {
    let mut rest = v;
    while let Some(i) = rest.find("${") {
        let after = &rest[i + 2..];
        let Some(end) = after.find('}') else {
            c.err(path, format!("「{v}」里的 ${{ 没有配对的 }}"));
            return;
        };
        let name = &after[..end];
        let set = m.machine.env.contains_key(name)
            || (!m.variants.is_empty() && m.variants.iter().all(|va| va.env.contains_key(name)));
        if !set {
            c.err(path, format!("${{{name}}} 没有在 machine.env 或每个变体的 env 里设置"));
        }
        rest = &after[end + 1..];
    }
}

fn check_size(c: &mut Out, path: &str, inp: &Input) {
    let at = |k: &str| format!("{path}.{k}");
    if let Some(a) = &inp.aspects {
        check_aspects(c, &at("aspects"), a);
    }
    if let Some(v) = &inp.custom {
        check_custom(c, &at("custom"), v);
    }
    let mut seen: Vec<f64> = Vec::new();
    for (j, mp) in inp.megapixels.iter().flatten().enumerate() {
        let p = format!("{path}.megapixels[{j}]");
        if !(0.1..=16.0).contains(&mp.value) {
            c.err(format!("{p}.value"), "清晰度要在 0.1～16 MP 之间");
        } else if seen.contains(&mp.value) {
            c.err(format!("{p}.value"), format!("清晰度 {} 重复了", num(mp.value)));
        }
        seen.push(mp.value);
        opt(c, &format!("{p}.label"), mp.label.as_deref(), LABEL, false);
    }
    opt(c, &at("mp_label"), inp.mp_label.as_deref(), TEXT, false);
    opt(c, &at("fit_note"), inp.fit_note.as_deref(), TEXT, true);
    if inp.snap == Some(0) {
        c.err(at("snap"), "snap 要大于 0");
    }
    if inp.max_side == Some(0) {
        c.err(at("max_side"), "max_side 要大于 0");
    }
}

/// `aspects`: `"w:h"` strings, or `false`.
fn check_aspects(c: &mut Out, path: &str, v: &Value) {
    match v {
        Value::Bool(false) => {}
        Value::Array(items) => {
            let mut seen = HashSet::new();
            for (j, it) in items.iter().enumerate() {
                match it.as_str() {
                    Some(s) if valid_aspect(s) => {
                        if !seen.insert(s) {
                            c.err(format!("{path}[{j}]"), format!("比例「{s}」重复了"));
                        }
                    }
                    _ => c.err(format!("{path}[{j}]"), "比例要写成 \"宽:高\"（加引号），例如 \"16:9\""),
                }
            }
        }
        _ => c.err(path, "aspects 要写成比例的列表，或者 false（不显示画面比例）"),
    }
}

/// `custom`: the range of the custom width and height, `{min, max, step}`, or `false`.
fn check_custom(c: &mut Out, path: &str, v: &Value) {
    if matches!(v, Value::Bool(false)) {
        return;
    }
    let Some(o) = object(c, path, v, &["min", "max", "step"], "{min, max, step}，或者 false（不能自定义尺寸）") else {
        return;
    };
    let positive = |k: &str| o.get(k).map(|n| n.as_f64().filter(|f| *f > 0.0));
    for k in ["min", "max", "step"] {
        if let Some(None) = positive(k) {
            c.err(format!("{path}.{k}"), format!("{k} 要是大于 0 的数字"));
        }
    }
    if let (Some(Some(lo)), Some(Some(hi))) = (positive("min"), positive("max")) {
        if lo > hi {
            c.err(format!("{path}.min"), "min 不能大于 max");
        }
    }
}

/// The formats an `accept` list may name.
fn accept_for(kind: &str) -> &'static [&'static str] {
    if kind == "audio" {
        &AUDIO_ACCEPT[..]
    } else {
        &IMAGE_ACCEPT[..]
    }
}

/// An `images` or `audio` input.
fn check_files(c: &mut Out, path: &str, inp: &Input) {
    let at = |k: &str| format!("{path}.{k}");
    let kind = inp.kind.as_str();
    let allowed = accept_for(kind);
    let mut seen = HashSet::new();
    for (j, a) in inp.accept.iter().flatten().enumerate() {
        if !allowed.contains(&a.as_str()) {
            c.err(format!("{path}.accept[{j}]"), format!("accept 只能是 {}", allowed.join("、")));
        } else if !seen.insert(a.as_str()) {
            c.err(format!("{path}.accept[{j}]"), format!("「{a}」重复了"));
        }
    }
    if inp.max_seconds.is_some_and(|n| !(1..=600).contains(&n)) {
        c.err(at("max_seconds"), "max_seconds 要在 1～600 之间");
    }
    if let Some(mx) = inp.max {
        check_max(c, &at("max"), kind, mx, None);
    }
    if inp.max_mb.is_some_and(|mb| !(1.0..=200.0).contains(&mb)) {
        c.err(at("max_mb"), "max_mb 要在 1～200 之间");
    }
    if let Some(s) = &inp.slots {
        check_slots(c, &at("slots"), s);
    }
}

fn check_slots(c: &mut Out, path: &str, slots: &[String]) {
    for (j, s) in slots.iter().enumerate() {
        field(c, &format!("{path}[{j}]"), s, TEXT, false);
    }
}

fn check_loras(c: &mut Out, x: &Ctx, path: &str, inp: &Input) {
    let at = |k: &str| format!("{path}.{k}");
    if let Some(mx) = inp.max {
        check_max(c, &at("max"), "loras", mx, None);
    }
    if let Some(s) = &inp.strength {
        let p = at("strength");
        if let (Some(lo), Some(hi)) = (s.min, s.max) {
            if lo > hi {
                c.err(format!("{p}.min"), "min 不能大于 max");
            }
        }
        if s.step.is_some_and(|st| st <= 0.0) {
            c.err(format!("{p}.step"), "step 要大于 0");
        }
        if s.default.is_some_and(|d| !in_range(d, s.min, s.max)) {
            c.err(format!("{p}.default"), range_msg(s.min, s.max));
        }
    }
    match &inp.options {
        Some(o) => check_options(c, x, &at("options"), o, false),
        None => c.err(path, "loras 类型要有 options（从哪个列表读 LoRA）"),
    }
    if let Some(info) = inp.info.as_deref() {
        if !x.m.settings.iter().any(|s| s.id == info && s.kind == "models") {
            c.err(at("info"), format!("没有 models 类型的设置「{info}」"));
        }
    }
    if let Some(t) = &inp.triggers {
        let p = at("triggers");
        if let Some(into) = t.into.as_deref() {
            if !x.inputs.get(into).is_some_and(|i| i.kind == "textarea") {
                c.err(format!("{p}.into"), format!("「{into}」不是 textarea 输入项"));
            }
        }
        opt(c, &format!("{p}.title"), t.title.as_deref(), TEXT, false);
        for (j, s) in t.show.iter().flatten().enumerate() {
            check_regex(c, &format!("{p}.show[{j}].match"), &s.pattern);
            field(c, &format!("{p}.show[{j}].as"), &s.replace, TEXT, true);
        }
        if let Some(lead) = t.lead.as_deref() {
            check_regex(c, &format!("{p}.lead"), lead);
        }
    }
    opt(c, &at("empty"), inp.empty.as_deref(), TEXT, false);
    opt(c, &at("empty_none"), inp.empty_none.as_deref(), TEXT, false);
}

/// `max` of an input, or a mode's override of it.
fn check_max(c: &mut Out, path: &str, kind: &str, max: f64, min: Option<f64>) {
    let whole = max.fract() == 0.0;
    let (bad, msg) = match kind {
        "number" => (min.is_some_and(|lo| lo > max), "max 不能小于 min"),
        "seed" => (!(whole && (1.0..=MAX_SEED).contains(&max)), "max 要是 1～4503599627370496（2⁵²）的整数"),
        "count" => (!(whole && (1.0..=32.0).contains(&max)), "max 要是 1～32 的整数"),
        "images" | "audio" => (!(whole && (1.0..=8.0).contains(&max)), "max 要是 1～8 的整数"),
        "loras" => (!(whole && max >= 1.0), "max 要是不小于 1 的整数"),
        _ => (false, ""),
    };
    if bad {
        c.err(path, msg);
    }
}

fn check_override(c: &mut Out, path: &str, inp: &Input, ov: &Override) {
    let kind = inp.kind.as_str();
    let at = |k: &str| format!("{path}.{k}");
    for key in set_keys(ov) {
        let types = override_types(&key);
        if !types.contains(&kind) {
            c.err(format!("{path}.{key}"), format!("override 的 {key} 只用于 {} 类型", types.join("、")));
        }
    }
    opt(c, &at("label"), ov.label.as_deref(), LABEL, false);
    opt(c, &at("placeholder"), ov.placeholder.as_deref(), TEXT, true);
    opt(c, &at("help"), ov.help.as_deref(), TEXT, true);
    if let Some(r) = &ov.required {
        check_required(c, &at("required"), r);
    }
    if let Some(s) = &ov.slots {
        check_slots(c, &at("slots"), s);
    }
    if let Some(mx) = ov.max {
        check_max(c, &at("max"), kind, mx, inp.min);
    }
    if let Some(a) = &ov.aspects {
        check_aspects(c, &at("aspects"), a);
    }
    opt(c, &at("fit_note"), ov.fit_note.as_deref(), TEXT, true);
}

/// A chat page's buttons: `send` only, and the composer is its target.
fn check_chat_action(c: &mut Out, path: &str, a: &Action) {
    match a.act.as_str() {
        "send" if a.mode.is_some() || a.input.is_some() => {
            c.err(path, "对话页的 send 不写 mode 和 input：图片放进输入框")
        }
        "send" => {}
        _ => c.err(format!("{path}.do"), "对话页的按钮只能是 send"),
    }
}

fn check_action(c: &mut Out, x: &Ctx, path: &str, a: &Action) {
    field(c, &format!("{path}.label"), &a.label, TEXT, false);
    if x.chat {
        check_chat_action(c, path, a);
        return;
    }
    match a.act.as_str() {
        "reuse" | "copy" => {
            if a.mode.is_some() || a.input.is_some() {
                c.err(path, format!("{} 不用写 mode 和 input（只有 send 要写）", a.act));
            }
        }
        "send" => match (a.mode.as_deref(), a.input.as_deref()) {
            (Some(md), Some(id)) => {
                if !x.modes.contains(md) {
                    c.err(format!("{path}.mode"), format!("没有生成方式「{md}」"));
                } else {
                    match x.inputs.get(id) {
                        Some(inp) if is_file(inp) && in_mode(inp, md) => {}
                        Some(inp) if is_file(inp) => {
                            c.err(format!("{path}.input"), format!("「{id}」不在方式「{md}」里（看它的 modes）"))
                        }
                        _ => c.err(
                            format!("{path}.input"),
                            format!("「{id}」不是图片输入项（type: images）或声音输入项（type: audio）"),
                        ),
                    }
                }
            }
            _ => c.err(path, "send 要写 mode 和 input：图片送到哪个方式的哪个输入项"),
        },
        other => c.err(format!("{path}.do"), format!("do 只能是 reuse、copy 或 send（写的是「{other}」）")),
    }
}

// ---------- small helpers ----------

/// Keys that belong to some input types only.
fn type_keys(kind: &str) -> &'static [&'static str] {
    match kind {
        "text" => &["placeholder", "maxlength", "pattern", "pattern_message", "empty"],
        "textarea" => &["placeholder", "rows", "maxlength", "prompt", "expand", "expand_model"],
        "number" => &["min", "max", "step", "display", "digits", "ends"],
        "select" => &["options", "available", "follow", "names", "retired", "mark_default", "keep_unknown"],
        "seed" => &["max", "random_label", "random_help"],
        "count" => &["max"],
        "size" => &["aspects", "custom", "megapixels", "mp_label", "fit_note", "snap", "max_side"],
        "images" => &["accept", "max", "max_mb", "slots", "library"],
        "audio" => &["accept", "max", "max_mb", "slots", "library", "record", "max_seconds"],
        "loras" => &["max", "strength", "options", "info", "triggers", "empty", "empty_none"],
        "note" => &["text"],
        "boxes" => &["canvas"],
        _ => &[],
    }
}

/// The types (of `among`) that have this key.
fn types_with(key: &str, among: &[&'static str]) -> Vec<&'static str> {
    among.iter().copied().filter(|t| type_keys(t).contains(&key)).collect()
}

/// The input types an override field applies to.
fn override_types(field: &str) -> &'static [&'static str] {
    match field {
        "label" | "help" | "required" => &VALUE_TYPES,
        "placeholder" => &["text", "textarea"],
        "slots" => &["images", "audio"],
        "max" => &["number", "seed", "count", "images", "audio", "loras"],
        "aspects" | "fit_note" => &["size"],
        "expand" => &["textarea"],
        _ => &[],
    }
}

/// A text of the page: one line, at most `max` characters, empty only where allowed.
fn field(c: &mut Out, path: &str, v: &str, max: usize, may_be_empty: bool) {
    let what = last_key(path);
    if v.trim().is_empty() {
        if !may_be_empty {
            c.err(path, format!("{what} 不能为空"));
        }
    } else if v.chars().count() > max {
        c.err(path, format!("{what} 最多 {max} 个字符"));
    } else if v.chars().any(char::is_control) {
        c.err(path, format!("{what} 里不能有换行或其他控制字符"));
    }
}

fn opt(c: &mut Out, path: &str, v: Option<&str>, max: usize, may_be_empty: bool) {
    if let Some(v) = v {
        field(c, path, v, max, may_be_empty);
    }
}

fn ok_text(v: &str, max: usize) -> bool {
    !v.trim().is_empty() && v.chars().count() <= max && !v.chars().any(char::is_control)
}

/// The last key of a YAML path, to name it in a message (`page.modes[1].label` -> `label`).
fn last_key(path: &str) -> &str {
    let tail = path.rsplit('.').next().unwrap_or(path);
    tail.split('[').next().unwrap_or(tail)
}

/// `path.key` when the key can be part of a YAML path, else `path` (the message names the key).
fn sub(path: &str, key: &str) -> String {
    let plain = !key.is_empty() && key.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-');
    if plain {
        format!("{path}.{key}")
    } else {
        path.to_string()
    }
}

/// The keys written in a mapping that was read into `v` (fields that are not null).
fn set_keys<T: Serialize>(v: &T) -> Vec<String> {
    match serde_json::to_value(v) {
        Ok(Value::Object(o)) => o.into_iter().filter(|(_, x)| !x.is_null()).map(|(k, _)| k).collect(),
        _ => Vec::new(),
    }
}

/// The input exists in this mode: listed in its `modes`, or it has none.
fn in_mode(inp: &Input, mode: &str) -> bool {
    inp.modes.as_ref().is_none_or(|ms| ms.iter().any(|m| m == mode))
}

fn is_file(inp: &Input) -> bool {
    FILE_INPUTS.contains(&inp.kind.as_str())
}

/// `[A-Za-z][A-Za-z0-9_]{0,39}`: an input id (camelCase allowed, decision D4).
fn valid_input_id(s: &str) -> bool {
    let b = s.as_bytes();
    (1..=40).contains(&b.len()) && b[0].is_ascii_alphabetic() && b.iter().all(|ch| ch.is_ascii_alphanumeric() || *ch == b'_')
}

/// `[A-Za-z][A-Za-z0-9_-]{0,39}`: a list name (`ctx.lists.<name>` in build.js).
fn valid_list_name(s: &str) -> bool {
    let b = s.as_bytes();
    (1..=40).contains(&b.len())
        && b[0].is_ascii_alphabetic()
        && b.iter().all(|ch| ch.is_ascii_alphanumeric() || *ch == b'_' || *ch == b'-')
}

/// A ComfyUI model folder name such as `loras`: no path.
fn plain_folder(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && !s.starts_with('.')
        && s.chars().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '.'))
}

/// `Node.input`, e.g. `KSampler.sampler_name`: a node type and one of its inputs.
fn node_input(s: &str) -> bool {
    let Some((node, input)) = s.rsplit_once('.') else { return false };
    ok_text(node, VALUE)
        && !node.contains('/')
        && !input.is_empty()
        && input.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
}

/// `w:h` with digits on both sides, e.g. `16:9`.
fn valid_aspect(s: &str) -> bool {
    s.split_once(':').is_some_and(|(w, h)| {
        !w.is_empty() && !h.is_empty() && w.bytes().all(|b| b.is_ascii_digit()) && h.bytes().all(|b| b.is_ascii_digit())
    })
}

fn in_range(n: f64, min: Option<f64>, max: Option<f64>) -> bool {
    min.is_none_or(|lo| n >= lo) && max.is_none_or(|hi| n <= hi)
}

fn range_msg(min: Option<f64>, max: Option<f64>) -> String {
    match (min, max) {
        (Some(lo), Some(hi)) => format!("要是 {}～{} 之间的数字", num(lo), num(hi)),
        (Some(lo), None) => format!("要是不小于 {} 的数字", num(lo)),
        (None, Some(hi)) => format!("要是不大于 {} 的数字", num(hi)),
        (None, None) => "要是数字".to_string(),
    }
}

/// A number as plugin.yaml would write it (no `.0` on whole numbers).
fn num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        (n as i64).to_string()
    } else {
        n.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugins::check_manifest;

    /// What the page checks look at outside `page:`: two variants (DIT in both, ONLY_A in one),
    /// TE in machine.env, and a models setting with two folders.
    const HEAD: &str = r##"id: test-page
name: 测试页面
version: 1.0.0
kind: image
variants:
  - id: a
    env: {DIT: a.safetensors, ONLY_A: x}
  - id: b
    env: {DIT: b.safetensors}
settings:
  - id: extra_models
    type: models
    folders:
      loras: /models/loras
      vae: /models/vae
machine:
  start: bash start.sh
  env:
    TE: te.safetensors
"##;

    /// A page with one input of every type. Input indices: images 0, prompt 1, size 2, steps 3,
    /// count 4, seed 5, sampler 6, unet 7, loras 8, slg 9, layers 10, the note 11.
    const BASE: &str = r##"page:
  runner: comfyui
  build: build.js
  paste_mode: edit
  lists:
    loras: {models: loras}
    samplers: {enum: KSampler.sampler_name}
  modes:
    - id: t2i
      label: 文生图
      color: coral
      defaults: {steps: 20, sampler: euler}
    - id: edit
      label: 改图
      color: mint
      override:
        images: {max: 2, slots: [要改的图, "参考图 {n}"]}
  inputs:
    - id: images
      type: images
      modes: [edit]
      accept: [png, jpeg]
      max_mb: 40
      required: 先选一张图片
    - id: prompt
      type: textarea
      label: 提示词
      prompt: true
      required: 先写提示词
    - id: size
      type: size
      aspects: ["1:1", "16:9"]
      megapixels:
        - {value: 1, label: 1 MP}
      default: {aspect: "1:1", mp: 1}
    - {id: steps, type: number, label: 步数, min: 1, max: 100, step: 1}
    - {id: count, type: count, max: 8}
    - {id: seed, type: seed, default: {value: 0, random: true}}
    - id: sampler
      type: select
      available: samplers
      options: [euler, {value: er_sde, help: 细节丰富}]
    - id: unet
      type: select
      options: {list: loras, match: moss}
      follow: ${DIT}
    - id: loras
      type: loras
      max: 4
      options:
        list: loras
        exclude: ["${TE}"]
        before_machine: {setting: extra_models, folder: loras}
      info: extra_models
      triggers:
        into: prompt
        show:
          - {match: 'a(.*?)b', as: 'x $1'}
    - {id: slg, type: toggle, label: SLG}
    - {id: layers, type: text, when: {slg: true}, empty: default, maxlength: 40}
    - type: note
      text: 说明
  outputs:
    - id: image
      type: image
      pending: true
  actions:
    - {do: reuse, label: 复用参数}
    - {do: send, label: 拿去改图, mode: edit, input: images}
  reset:
    keep: [prompt]
"##;

    /// The smallest useful page (docs/architecture.md).
    const SMALLEST: &str = r##"page:
  runner: comfyui
  build: build.js
  modes:
    - id: main
      label: 生成
  inputs:
    - id: prompt
      type: textarea
      label: 提示词
      prompt: true
      required: 先写提示词
  outputs:
    - id: image
      type: image
      pending: true
"##;

    /// What the MOSS draft needs outside `page:` (docs/architecture.md, plugin.yaml).
    const MOSS_HEAD: &str = r##"id: moss-image
name: MOSS 生图
version: 1.1.0
kind: image
gpu: required
variants:
  - id: standard
    name: 标准
    vram_gb: 14
    when: { gpu: "T4" }
    env:
      MOSS_DIT: moss_image_sft_int8_convrot.safetensors
      MOSS_VAE: flux2-vae_small.safetensors
  - id: quality
    name: 高画质
    vram_gb: 20
    env:
      MOSS_DIT: moss_image_sft_bf16.safetensors
      MOSS_VAE: flux2-vae.safetensors
tokens: [huggingface, civitai]
settings:
  - id: extra_models
    type: models
    label: 额外模型
    folders:
      loras: ${COMFY_DIR}/models/loras
      checkpoints: ${COMFY_DIR}/models/checkpoints
    default_folder: loras
machine:
  start: bash start.sh
  health: /system_stats
  env:
    COMFY_DIR: /content/ComfyUI
    MOSS_TE: Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors
    MOSS_EDIT_LORA: moss_image_edit_lora_rank_64_bf16.safetensors
    MOSS_CTL_LORA: moss_image_color_depth_control.safetensors
    MOSS_MOGE: moge_3_vitg_fp16.safetensors
web_ui:
  title: ComfyUI
"##;

    /// The complete `page:` of docs/architecture.md, as written there except one thing:
    /// edit's `defaults` leave out `enhance: false`, which names an input that is not in that
    /// mode (`the_design_draft_names_an_input_outside_its_mode`).
    const DRAFT: &str = r##"page:
  # ── 「创作」里「MOSS 生图」的页面 ─────────────────────────────────────────────
  # 面板按这一段生成页面：上面一排是生成方式（modes），左边是表单（inputs），右边是结果和本次任务。
  # 点「生成」时，build.js 把表单里的值变成 ComfyUI 的工作流，面板交给选中机器上的 ComfyUI。
  # 改了这一段或 build.js，保存后刷新页面就用上，不用重新部署。写法见「插件」页的「插件编写说明」。
  runner: comfyui              # 用 ComfyUI 出图：提交工作流、看进度、取结果
  build: build.js              # 把表单变成工作流的脚本（在隔离环境里运行，不能联网）
  migrate: moss-gen            # 接过旧生图页在这个浏览器里记下的参数、任务和机器，以及旧图片里的参数
  deploy_hint: 第一次大约两三分钟
  paste_mode: edit             # 文生图时粘贴或拖进图片：切换到「一句话改图」
  submit:
    label: 生成
    many: "生成 {n} 张"
  reset:
    label: 这个方式恢复默认参数
    keep: [prompt, negative, loras]    # 恢复默认时留着的

  # 从选中的机器读的列表（ComfyUI 的模型文件夹、节点的选项）；下面的选项和 build.js（ctx.lists）都用它们
  lists:
    loras: {models: loras}
    unets: {models: diffusion_models}
    clips: {models: text_encoders}
    vaes: {models: vae}
    samplers: {enum: KSampler.sampler_name}
    schedulers: {enum: KSampler.scheduler}
    moge: {enum: LoadMoGeModel.model_name}

  modes:
    - id: t2i
      label: 文生图
      sub: 用文字描述画面
      color: coral
      hint: 用文字描述想要的画面。开着「提示词增强」（高级设置里）时，一句话也会被扩写成详细的描述。
      override:
        prompt: {placeholder: 描述画面：主体、动作、场景、光线、风格……中文也可以}
      defaults: {steps: 25, cfg: 2.5, sampler: er_sde, scheduler: simple, slg: false, slgLayers: "22", slgEnd: 0.5, enhance: true}

    - id: edit
      label: 一句话改图
      sub: 说要改哪里
      color: mint
      hint: 上传要改的图，用一句话说怎么改，没提到的地方尽量保持原样。还可以再加两张参考图（比如要换上的衣服）。
      override:
        prompt: {label: 怎么改, placeholder: 例如：把她的外套换成黑色羊毛大衣，其他保持不变, required: 先写一句要怎么改}
        images: {max: 3, slots: [要改的图, "参考图 {n}"]}
        size: {aspects: false}
      defaults: {steps: 30, cfg: 4, sampler: euler, scheduler: normal, slg: true, slgLayers: "22", slgEnd: 1, editStrength: 1}

    - id: control
      label: 按参考图重画
      sub: 保留构图换内容
      color: blue
      hint: 自动估计参考图里的远近（深度图），保留构图和姿态，按提示词重新画内容和风格。
      override:
        prompt: {label: 新画面, placeholder: 描述新画面，例如：雨夜的赛博朋克街道，霓虹灯，电影感}
        images: {max: 1, slots: [参考图]}
        size: {aspects: false}
      defaults: {steps: 25, cfg: 3, sampler: er_sde, scheduler: simple, slg: true, slgLayers: "24", slgEnd: 1, enhance: false, ctlStrength: 1, ctlEnd: 0.6, shift: 5}

    - id: img2img
      label: 图生图重绘
      sub: 以原图为底重绘
      color: grape
      hint: 以原图为底按提示词重绘：重绘幅度越大，和原图差得越多。
      override:
        prompt: {placeholder: 描述重绘后的画面}
        images: {max: 1, slots: [原图]}
        size: {aspects: false}
      defaults: {steps: 25, cfg: 2.5, sampler: er_sde, scheduler: simple, slg: false, slgLayers: "22", slgEnd: 0.5, enhance: false, denoise: 0.6}

  groups:
    nums: {columns: 4}         # 步数、CFG、数量、种子一行四个（手机上两个一行）

  inputs:
    # ── 基本 ──
    - id: images
      type: images
      label: 图片
      modes: [edit, control, img2img]
      accept: [png, jpeg, webp]
      max_mb: 40
      library: true            # 「从素材库选」：素材库里上传过的图片
      required: 先选一张图片

    - id: prompt
      type: textarea
      label: 提示词
      prompt: true             # 这一栏是「提示词」：Ctrl+Enter 生成；LoRA 触发词加到这里；「复制提示词」复制它
      rows: 5
      required: 先写提示词

    - id: negative
      type: textarea
      label: 反向提示词（不想出现的内容）
      rows: 2
      default: nsfw, worst quality, bad anatomy, watermark, jpeg artifact

    - id: size
      type: size
      label: 画面比例
      aspects: ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "21:9"]
      custom: {min: 256, max: 2048, step: 16}       # 「自定义」的宽和高
      mp_label: 清晰度
      megapixels:
        - {value: 0.5, label: 0.5 MP（最快）}
        - {value: 1, label: 1 MP（推荐）}
        - {value: 1.5, label: 1.5 MP}
        - {value: 2, label: 2 MP（最慢）}
      fit_note: 按原图的比例缩放到这个大小           # 改图、重画、图生图没有画面比例，显示这句
      default: {aspect: "1:1", mp: 1, width: 1024, height: 1024}

    - {id: steps, type: number, label: 步数, group: nums, min: 1, max: 100, step: 1}
    - {id: cfg, type: number, label: CFG, group: nums, min: 0, max: 20, step: 0.1}
    - {id: count, type: count, label: 数量, group: nums, max: 8}
    - {id: seed, type: seed, label: 种子, group: nums, default: {value: 0, random: true}}

    - id: denoise
      type: number
      label: 重绘幅度
      modes: [img2img]
      display: slider
      min: 0.05
      max: 1
      step: 0.05
      digits: 2
      ends: [接近原图, 变化大]

    - id: loras
      type: loras
      label: LoRA
      max: 4
      strength: {min: -4, max: 4, step: 0.05, default: 1}
      options:
        list: loras
        exclude: ["${MOSS_EDIT_LORA}", "${MOSS_CTL_LORA}"]      # 改图、重画自己用的 LoRA 不列出来
        before_machine: {setting: extra_models, folder: loras}   # 还没读到机器上的列表时：「额外模型」里的 LoRA
      info: extra_models       # 名字和触发词来自「额外模型」设置
      triggers:
        into: prompt
        title: LoRA 触发词：点一下加进提示词
        show:
          - {match: '<\|artist\|>(.*?)<\|/artist\|>', as: '画师 $1'}
      empty: 没有用 LoRA。
      empty_none: "机器上还没有 LoRA：可以在「插件」页「{plugin}」的设置里添加额外模型。"

    # ── 高级设置 ──
    - id: sampler
      type: select
      label: 采样器
      section: advanced
      available: samplers      # 只列机器上有的
      options:
        - {value: er_sde, help: 细节丰富，质感好}
        - {value: euler, help: 最基础、最稳妥，画面干净}
        - {value: dpmpp_2m, help: 线条清晰，步数少时也能收敛}
        - {value: dpmpp_2m_sde, help: 纹理和细节更多，适合多跑几步}
        - {value: euler_ancestral, help: 每步加入新的噪点，画面柔和、变化多}
    - id: scheduler
      type: select
      label: 调度器
      section: advanced
      available: schedulers
      options:
        - {value: simple, help: 步子均匀分布}
        - {value: normal, help: 也是均匀分布，和 simple 差别很小}
        - {value: beta, help: 构图和收尾细节多分几步，中间少分}
    - type: note
      section: advanced
      text: 采样器决定每一步怎样去掉噪点，调度器决定步子怎样分配。拿不准就用标着「默认」的；这几种采样器每步用时一样。

    - id: unet
      type: select
      label: 扩散模型
      section: advanced
      options: {list: unets, match: moss_image}
      follow: ${MOSS_DIT}       # 第一项「跟随部署设置」：这台机器部署时下载的文件（plugin.yaml 的 env）
      names:                    # 文件名: [显示的名字, 一句说明]
        moss_image_sft_bf16.safetensors: [SFT BF16 高画质, 原始精度，画质最好]
        moss_image_sft_int8_convrot.safetensors: [SFT int8 标准, int8 压缩版，体积减半，画质略低]
        moss_image_base_bf16.safetensors: [Base BF16, 未经后训练，适合配社区 LoRA]
        moss_image_base_int8_convrot.safetensors: [Base int8, 未经后训练的 int8 压缩版]
    - id: clip
      type: select
      label: 文本编码器
      section: advanced
      options: {list: clips, match: 'qwen3\.5'}
      follow: ${MOSS_TE}
      retired: [qwen3.5_9b_w4a8_gptq.safetensors]   # 已不再下载：之前选了它的，改回「跟随部署设置」
      names:
        Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors: [Qwen3.5 Heretic, 去掉拒答的版本，两种组合都用它]
        qwen3.5_9b_w4a8_gptq.safetensors: [Qwen3.5 9B w4a8, 官方旧版 4 位压缩，已不再下载]
        qwen3.5_9b_int8_convrot.safetensors: [Qwen3.5 9B int8, 官方版，int8 压缩]
        qwen3.5_9b_bf16.safetensors: [Qwen3.5 9B BF16, 官方版，原始精度，很占显存]
    - id: vae
      type: select
      label: VAE
      section: advanced
      options: {list: vaes, match: flux2}
      follow: ${MOSS_VAE}
      names:
        flux2-vae.safetensors: [完整 VAE, FLUX.2 完整版，和小号只差像素级细节]
        flux2-vae_small.safetensors: [小号 VAE, 体积小四分之一，画质几乎一样]
    - type: note
      section: advanced
      text: 扩散模型负责画图，文本编码器负责读懂提示词，VAE 负责把画好的结果变成图片。拿不准就用「跟随部署设置」。

    - {id: editStrength, type: number, label: 改图 LoRA 强度, section: advanced, modes: [edit], min: 0, max: 2, step: 0.05}
    - {id: ctlStrength, type: number, label: 参考强度, section: advanced, modes: [control], min: 0, max: 3, step: 0.05}
    - {id: ctlEnd, type: number, label: 参考作用到（0~1）, section: advanced, modes: [control], min: 0.05, max: 1, step: 0.05}
    - {id: shift, type: number, label: 采样偏移 shift, section: advanced, modes: [control], min: 0, max: 20, step: 0.1}

    - id: enhance
      type: toggle
      label: 提示词增强（先让文本模型把提示词扩写成详细的英文描述）
      section: advanced
      group: checks
      modes: [t2i, control, img2img]
    - {id: slg, type: toggle, label: SLG 跳层引导（细节更清楚，稍慢）, section: advanced, group: checks}
    - {id: preview, type: toggle, label: 生成时显示实时预览, section: advanced, group: checks, default: true}
    - {id: slgLayers, type: text, label: SLG 跳过的层, section: advanced, group: slg, when: {slg: true}, maxlength: 40, empty: default}
    - {id: slgEnd, type: number, label: SLG 作用到（0~1）, section: advanced, group: slg, when: {slg: true}, min: 0.05, max: 1, step: 0.05}

  outputs:
    - id: image
      type: image
      label: 图片
      pending: true            # 新图先等「放入素材库」或「丢弃」
    - id: enhanced
      type: text
      label: 增强后的提示词      # 哪个节点出这段文字由 build.js 告诉面板（PreviewAny）

  actions:                     # 放大看图时的按钮：这个页面的图，也包括素材库里的图
    - {do: reuse, label: 复用参数}
    - {do: copy, label: 复制提示词}
    - {do: send, label: 拿去改图, mode: edit, input: images}
    - {do: send, label: 按它的构图重画, mode: control, input: images}
    - {do: send, label: 拿去图生图, mode: img2img, input: images}

  progress:
    stages:                    # 正在运行的节点 -> 进度里显示的步骤
      KSampler: 采样
      SamplerCustom: 采样
      TextGenerateV2: 扩写提示词
      MoGeInference: 估计深度
      MoGeRender: 生成深度图
      LoadMoGeModel: 加载深度模型
      UNETLoader: 加载模型
      CLIPLoader: 加载文本编码器
      VAELoader: 加载 VAE
      LoraLoaderModelOnly: 加载 LoRA
      CLIPTextEncode: 编码提示词
      TextEncodeMOSSImageEdit: 编码图片和指令
      VAEDecode: 解码图片
      VAEEncode: 编码原图
      SaveImage: 保存
      LoadImage: 读取图片
      ImageScaleToTotalPixels: 缩放图片
      MOSSImageControl: 准备参考
"##;

    fn page(body: &str) -> String {
        format!("{HEAD}{body}")
    }

    /// BASE with `from` (which must occur exactly once) replaced by `to`.
    fn with(from: &str, to: &str) -> String {
        assert_eq!(BASE.matches(from).count(), 1, "{from:?} must occur once in BASE");
        page(&BASE.replacen(from, to, 1))
    }

    /// The problems of a plugin.yaml whose parts outside `page:` are fine.
    fn problems_of(text: &str) -> Vec<(String, String)> {
        let (m, problems) = check_manifest(text, None);
        assert!(m.is_some(), "plugin.yaml must read: {problems:?}");
        problems.into_iter().map(|p| (p.path, p.message)).collect()
    }

    #[test]
    fn a_page_with_every_input_type_passes() {
        let found = problems_of(&page(BASE));
        assert!(found.is_empty(), "{found:?}");
    }

    #[test]
    fn the_smallest_page_passes() {
        let found = problems_of(&page(SMALLEST));
        assert!(found.is_empty(), "{found:?}");
    }

    #[test]
    fn the_design_draft_passes() {
        let found = problems_of(&format!("{MOSS_HEAD}{DRAFT}"));
        assert!(found.is_empty(), "{found:?}");
    }

    /// As the MOSS page has it, edit's defaults name `enhance`, an input of the other three modes:
    /// that one entry is refused.
    #[test]
    fn the_design_draft_names_an_input_outside_its_mode() {
        let without = r#"slgLayers: "22", slgEnd: 1, editStrength: 1}"#;
        let written = r#"slgLayers: "22", slgEnd: 1, enhance: false, editStrength: 1}"#;
        assert_eq!(DRAFT.matches(without).count(), 1);
        let found = problems_of(&format!("{MOSS_HEAD}{}", DRAFT.replacen(without, written, 1)));
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!(found[0].0, "page.modes[1].defaults.enhance");
        assert!(found[0].1.contains("不在方式「edit」里"), "{found:?}");
    }

    /// The MOSS-Image plugin the panel ships passes, page included (the CI test job has the
    /// whole repository).
    #[test]
    fn the_builtin_moss_plugin_passes() {
        let (m, problems) = check_manifest(include_str!("../plugins/moss-image/plugin.yaml"), Some("moss-image"));
        assert!(problems.is_empty(), "{problems:?}");
        assert!(m.and_then(|m| m.spec).is_some(), "the page reads");
    }

    #[test]
    fn the_legacy_page_is_refused() {
        for body in ["page:\n  legacy: moss-gen\n", "page:\n  legacy: moss-gen\n  runner: comfyui\n", "page:\n  legacy: other\n"] {
            let found = problems_of(&page(body));
            assert_eq!(found.len(), 1, "{found:?}");
            assert!(found[0].0 == "page.legacy" && found[0].1.contains("已不再支持"), "{found:?}");
        }
    }

    /// Unknown keys are errors of the parser, with their YAML path and a line in the page.
    #[test]
    fn unknown_keys_are_refused_with_their_place() {
        let cases = [
            ("  runner: comfyui\n", "  runner: comfyui\n  colour: red\n", "colour", "page"),
            ("      prompt: true\n", "      prompt: true\n      rowz: 5\n", "rowz", "page.inputs"),
        ];
        for (from, to, key, at) in cases {
            let (_, problems) = check_manifest(&with(from, to), None);
            let p = problems
                .iter()
                .find(|p| p.message.contains(&format!("不认识的键「{key}」")))
                .unwrap_or_else(|| panic!("{key}: {problems:?}"));
            assert!(p.path.starts_with(at), "{p:?}");
            assert!(p.line > HEAD.lines().count(), "{p:?}");
        }
    }

    /// (replace this in BASE, with this, the problem's path, part of its message)
    const BAD: &[(&str, &str, &str, &str)] = &[
        // the page itself
        ("  build: build.js\n", "  build: build.py\n", "page.build", ".js"),
        ("  runner: comfyui\n", "  runner: openai-chat\n", "page.runner", "runner: openai-chat 要和 api: {kind: openai-chat} 一起写"),
        ("  runner: comfyui\n", "  runner: other\n", "page.runner", "不认识"),
        ("  runner: comfyui\n", "", "page", "缺少必填的键「runner」"),
        ("  build: build.js\n", "  build: build.js\n  layout: chat\n", "page.layout", "layout: chat 要和 runner: openai-chat 一起用"),
        ("  build: build.js\n", "  build: build.js\n  layout: wide\n", "page.layout", "不认识"),
        ("  build: build.js\n", "  build: build.js\n  chat: {max_images: 3}\n", "page.chat", "chat 只用于 layout: chat"),
        ("  build: build.js\n", "  build: build.js\n  http:\n    view: /f/{file}\n", "page.http", "http 只用于 runner: http"),
        ("  build: build.js\n", "  build: build.js\n  migrate: other\n", "page.migrate", "moss-gen"),
        ("  paste_mode: edit\n", "  paste_mode: t2i\n", "page.paste_mode", "没有图片输入项"),
        // lists
        ("    loras: {models: loras}\n", "    loras: {models: a/b}\n", "page.lists.loras.models", "不是文件夹名"),
        ("{enum: KSampler.sampler_name}", "{enum: KSampler}", "page.lists.samplers.enum", "节点类型.输入名"),
        ("    loras: {models: loras}\n", "    loras: {models: loras, get: /x}\n", "page.lists.loras", "列表 {get, pick} 只用于 runner: http"),
        // modes
        ("    - id: t2i\n", "    - id: T2I\n", "page.modes[0].id", "方式 id"),
        ("    - id: edit\n", "    - id: t2i\n", "page.modes[1].id", "重复了"),
        ("      color: coral\n", "      color: red\n", "page.modes[0].color", "color 只能是"),
        ("      label: 文生图\n", "      label: 这是一个非常非常长的生成方式名字\n", "page.modes[0].label", "最多 12 个字符"),
        ("sampler: euler}", "sampler: euler, nope: 1}", "page.modes[0].defaults.nope", "不是输入项"),
        ("{steps: 20,", "{steps: 200,", "page.modes[0].defaults.steps", "1～100"),
        ("sampler: euler}", "sampler: dpm}", "page.modes[0].defaults.sampler", "不在 options 里"),
        ("sampler: euler}", "sampler: euler, images: []}", "page.modes[0].defaults.images", "不在方式「t2i」里"),
        ("images: {max: 2,", "images: {max: 9,", "page.modes[1].override.images.max", "1～8"),
        (
            "      color: coral\n",
            "      color: coral\n      override:\n        prompt: {aspects: false}\n",
            "page.modes[0].override.prompt.aspects",
            "只用于 size 类型",
        ),
        (
            "      color: coral\n",
            "      color: coral\n      override:\n        images: {max: 1}\n",
            "page.modes[0].override.images",
            "不在方式「t2i」里",
        ),
        // inputs: ids, types, keys
        ("{id: slg, type: toggle,", "{id: slg, type: checkbox,", "page.inputs[9].type", "type 只能是"),
        ("{id: slg, type: toggle,", "{id: slg, type: boxes,", "page.inputs[9].type", "以后的阶段"),
        ("max: 100, step: 1}", "max: 100, step: 1, rows: 3}", "page.inputs[3].rows", "rows 只用于 textarea 类型"),
        ("max: 100, step: 1}", "max: 100, step: 1, expand: true}", "page.inputs[3].expand", "expand 只用于 textarea 类型"),
        ("{id: count, type: count,", "{id: steps, type: count,", "page.inputs[4].id", "重复了"),
        ("{id: slg, type: toggle,", "{id: 9slg, type: toggle,", "page.inputs[9].id", "输入项 id"),
        ("{id: count, type: count,", "{type: count,", "page.inputs[4]", "要有 id"),
        ("      modes: [edit]\n", "      modes: [nope]\n", "page.inputs[0].modes[0]", "没有生成方式「nope」"),
        ("when: {slg: true}", "when: {nope: true}", "page.inputs[10].when.nope", "不是输入项"),
        ("when: {slg: true}", "when: {slg: 1}", "page.inputs[10].when.slg", "true 或 false"),
        ("      label: 提示词\n", "      label: \"提示\\n词\"\n", "page.inputs[1].label", "换行"),
        ("      text: 说明\n", "", "page.inputs[11]", "要写 text"),
        ("      text: 说明\n", "      text: 说明\n      default: x\n", "page.inputs[11].default", "没有值"),
        (
            "    - type: note\n",
            "    - {id: neg, type: textarea, prompt: true}\n    - type: note\n",
            "page.inputs[11].prompt",
            "只能有一个",
        ),
        // values and ranges
        ("min: 1, max: 100, step: 1}", "min: 100, max: 1, step: 1}", "page.inputs[3].min", "min 不能大于 max"),
        ("max: 100, step: 1}", "max: 100, step: 0}", "page.inputs[3].step", "step 要大于 0"),
        ("{id: count, type: count, max: 8}", "{id: count, type: count, max: 33}", "page.inputs[4].max", "1～32"),
        ("{value: 0, random: true}", "{value: -1, random: true}", "page.inputs[5].default", "value 要是"),
        (r#"aspects: ["1:1", "16:9"]"#, r#"aspects: ["1:1", "16x9"]"#, "page.inputs[2].aspects[1]", "宽:高"),
        ("{value: 1, label: 1 MP}", "{value: 20, label: 20 MP}", "page.inputs[2].megapixels[0].value", "0.1～16"),
        (r#"{aspect: "1:1", mp: 1}"#, r#"{aspect: "4:3", mp: 1}"#, "page.inputs[2].default", "不在 aspects 里"),
        ("      max_mb: 40\n", "      max_mb: 0\n", "page.inputs[0].max_mb", "1～200"),
        ("      accept: [png, jpeg]\n", "      accept: [png, bmp]\n", "page.inputs[0].accept[1]", "accept 只能是"),
        // options, lists, references
        ("      available: samplers\n", "      available: samplers\n      default: dpm\n", "page.inputs[6].default", "不在 options 里"),
        ("      available: samplers\n", "      available: nope\n", "page.inputs[6].available", "没有列表「nope」"),
        ("{list: loras, match: moss}", "{list: nope, match: moss}", "page.inputs[7].options.list", "没有列表「nope」"),
        ("{list: loras, match: moss}", "{list: loras, match: 'a(?=b)'}", "page.inputs[7].options.match", "请用简单一点的写法"),
        ("follow: ${DIT}", "follow: ${NOPE}", "page.inputs[7].follow", "${NOPE}"),
        ("follow: ${DIT}", "follow: ${ONLY_A}", "page.inputs[7].follow", "${ONLY_A}"),
        ("      info: extra_models\n", "      info: other\n", "page.inputs[8].info", "没有 models 类型的设置「other」"),
        (
            "{setting: extra_models, folder: loras}",
            "{setting: extra_models, folder: unet}",
            "page.inputs[8].options.before_machine.folder",
            "没有文件夹「unet」",
        ),
        ("        exclude: [", "        exclud: [", "page.inputs[8].options", "不认识的键「exclud」"),
        ("        into: prompt\n", "        into: layers\n", "page.inputs[8].triggers.into", "不是 textarea"),
        ("{match: 'a(.*?)b', as: 'x $1'}", "{match: '(?<=a)b', as: 'x'}", "page.inputs[8].triggers.show[0].match", "请用简单一点的写法"),
        ("        into: prompt\n", "        into: prompt\n        lead: '(?<=a)b'\n", "page.inputs[8].triggers.lead", "请用简单一点的写法"),
        // 扩写: the machine's model is named by a select input, and only where there is a 扩写
        (
            "      prompt: true\n",
            "      prompt: true\n      expand: true\n      expand_model: steps\n",
            "page.inputs[1].expand_model",
            "不是 select 输入项",
        ),
        ("      prompt: true\n", "      prompt: true\n      expand_model: unet\n", "page.inputs[1].expand_model", "要和 expand: true 一起写"),
        ("max: 100, step: 1}", "max: 100, step: 1, expand_model: unet}", "page.inputs[3].expand_model", "expand_model 只用于 textarea 类型"),
        // groups, outputs, actions, reset
        ("  reset:\n", "  groups:\n    nums: {columns: 7}\n  reset:\n", "page.groups.nums.columns", "1～6"),
        ("      type: image\n      pending: true\n", "      type: text\n      pending: true\n", "page.outputs[0].pending", "只用于文件输出"),
        ("  actions:\n", "    - {id: image, type: text}\n  actions:\n", "page.outputs[1].id", "重复了"),
        ("{do: reuse, label: 复用参数}", "{do: delete, label: 删除}", "page.actions[0].do", "do 只能是"),
        ("mode: edit, input: images}", "mode: nope, input: images}", "page.actions[1].mode", "没有生成方式「nope」"),
        ("mode: edit, input: images}", "mode: edit, input: prompt}", "page.actions[1].input", "不是图片输入项"),
        ("keep: [prompt]", "keep: [nope]", "page.reset.keep[0]", "不是输入项"),
    ];

    #[test]
    fn each_kind_of_mistake_is_reported_where_it_is() {
        for &(from, to, path, msg) in BAD {
            let found = problems_of(&with(from, to));
            assert!(
                found.iter().any(|(p, m)| p == path && m.contains(msg)),
                "{from:?} -> {to:?}: expected {path}: …{msg}…, got {found:?}"
            );
        }
    }

    /// `GET /api/plugins` gets the page as read: every key, absent ones null, YAML names kept.
    #[test]
    fn the_page_goes_to_the_browser_as_read() {
        let (m, problems) = check_manifest(&page(BASE), None);
        assert!(problems.is_empty(), "{problems:?}");
        let spec = m.and_then(|m| m.spec).expect("the page reads");
        let v = serde_json::to_value(&spec).unwrap();
        assert!(v.as_object().unwrap().contains_key("layout") && v["layout"].is_null());
        assert!(v["inputs"][1].as_object().unwrap().contains_key("placeholder"));
        assert_eq!(v["inputs"][1]["type"], "textarea");
        assert_eq!(v["modes"][1]["override"]["images"]["max"], 2.0);
        assert_eq!(v["lists"]["samplers"]["enum"], "KSampler.sampler_name");
        assert_eq!(v["inputs"][6]["options"][1]["value"], "er_sde");
        assert_eq!(v["inputs"][8]["triggers"]["show"][0]["match"], "a(.*?)b");
        assert!(v["inputs"][8]["triggers"].as_object().unwrap().contains_key("lead"));
        assert_eq!(v["actions"][1]["do"], "send");
        assert!(v.as_object().unwrap().contains_key("web_ui_hint") && v["web_ui_hint"].is_null());
        assert_eq!(build_file(&spec), Some("build.js"));
    }

    /// The 扩写 row offers the machine's model by its name: `expand_model` names the select input
    /// that holds it. The bundled MOSS page names its text encoder.
    #[test]
    fn the_model_of_expand_is_a_select_input() {
        let page = with("      prompt: true\n", "      prompt: true\n      expand: true\n      expand_model: unet\n");
        let (m, problems) = check_manifest(&page, None);
        assert!(problems.is_empty(), "{problems:?}");
        let v = serde_json::to_value(m.and_then(|m| m.spec).expect("the page reads")).unwrap();
        assert_eq!(v["inputs"][1]["expand_model"], "unet");
        assert!(v["inputs"][0].as_object().unwrap().contains_key("expand_model") && v["inputs"][0]["expand_model"].is_null());
        let (moss, _) = check_manifest(include_str!("../plugins/moss-image/plugin.yaml"), Some("moss-image"));
        let moss = serde_json::to_value(moss.and_then(|m| m.spec).expect("the MOSS page reads")).unwrap();
        let prompt = moss["inputs"].as_array().unwrap().iter().find(|i| i["prompt"] == true).expect("a prompt input");
        assert_eq!(prompt["expand_model"], "clip");
    }

    /// `web_ui_hint` is a text like the page's others; the bundled MOSS page has one.
    #[test]
    fn a_page_may_say_what_the_plugins_own_ui_is_for() {
        let hinted = with("  build: build.js\n", "  build: build.js\n  web_ui_hint: 也可以直接用 ComfyUI\n");
        let (m, problems) = check_manifest(&hinted, None);
        assert!(problems.is_empty(), "{problems:?}");
        let v = serde_json::to_value(m.and_then(|m| m.spec).expect("the page reads")).unwrap();
        assert_eq!(v["web_ui_hint"], "也可以直接用 ComfyUI");
        let long = format!("  build: build.js\n  web_ui_hint: {}\n", "长".repeat(TEXT + 1));
        let found = problems_of(&with("  build: build.js\n", &long));
        assert!(found.len() == 1 && found[0].0 == "page.web_ui_hint", "{found:?}");
        let (moss, _) = check_manifest(include_str!("../plugins/moss-image/plugin.yaml"), Some("moss-image"));
        let moss = serde_json::to_value(moss.and_then(|m| m.spec).expect("the MOSS page reads")).unwrap();
        assert!(moss["web_ui_hint"].as_str().is_some_and(|t| t.contains("素材库")), "{}", moss["web_ui_hint"]);
    }

    #[test]
    fn helpers() {
        assert_eq!(last_key("page.modes[1].label"), "label");
        assert_eq!(last_key("page.inputs[0].slots[1]"), "slots");
        assert_eq!(sub("page.lists", "my list"), "page.lists");
        assert!(node_input("KSampler.sampler_name") && !node_input("KSampler") && !node_input("a/b.c"));
        assert!(valid_aspect("21:9") && !valid_aspect("16x9") && !valid_aspect(":9"));
        assert!(valid_input_id("slgLayers") && !valid_input_id("9x") && !valid_input_id("a-b"));
        assert_eq!(num(2.0), "2");
        assert_eq!(num(0.05), "0.05");
        assert!(valid_view("/files/{file}") && !valid_view("files/{file}") && !valid_view("/a/{file}/{file}"));
        assert!(valid_service_path("/voices") && !valid_service_path("//h/x") && !valid_service_path("/a/../b"));
        assert!(valid_pick("name_1") && valid_pick("_a") && !valid_pick("1a") && !valid_pick(""));
    }

    // ---------- stage 3: chat ----------

    /// plugin.yaml outside `page:` for a chat page.
    const CHAT_HEAD: &str = r##"id: chat-test
name: 对话测试
version: 1.0.0
kind: chat
settings:
  - id: model_name
    type: text
machine:
  start: bash start.sh
api:
  kind: openai-chat
  model_setting: model_name
"##;

    const CHAT_PAGE: &str = r##"page:
  runner: openai-chat
  layout: chat
  chat:
    placeholder: 输入消息
    max_images: 8
  inputs:
    - {id: temperature, type: number, label: 温度, min: 0, max: 2, step: 0.1, default: 0.7}
    - {id: style, type: select, options: [a, b]}
  actions:
    - {do: send, label: 拿去对话}
"##;

    fn chat_with(from: &str, to: &str) -> String {
        assert_eq!(CHAT_PAGE.matches(from).count(), 1, "{from:?} must occur once in CHAT_PAGE");
        format!("{CHAT_HEAD}{}", CHAT_PAGE.replacen(from, to, 1))
    }

    #[test]
    fn a_chat_page_passes_and_needs_no_build_file() {
        let text = format!("{CHAT_HEAD}{CHAT_PAGE}");
        let found = problems_of(&text);
        assert!(found.is_empty(), "{found:?}");
        let (m, _) = check_manifest(&text, None);
        let spec = m.and_then(|m| m.spec).expect("the page reads");
        assert_eq!(build_file(&spec), None);
        // with the key, the build file is expected as before
        let with_build = chat_with("  layout: chat\n", "  layout: chat\n  build: build.js\n");
        let (m, _) = check_manifest(&with_build, None);
        assert_eq!(m.and_then(|m| m.spec).as_ref().and_then(build_file), Some("build.js"));
        // layout may be left out: openai-chat implies chat
        let found = problems_of(&chat_with("  layout: chat\n", ""));
        assert!(found.is_empty(), "{found:?}");
    }

    const CHAT_BAD: &[(&str, &str, &str, &str)] = &[
        ("  layout: chat\n", "  layout: studio\n", "page.layout", "runner: openai-chat 只能用 layout: chat"),
        ("  layout: chat\n", "  layout: simple\n", "page.layout", "layout: simple 不能和 runner: openai-chat 一起用"),
        (
            "  runner: openai-chat\n  layout: chat\n",
            "  runner: comfyui\n  layout: chat\n",
            "page.layout",
            "layout: chat 要和 runner: openai-chat 一起用",
        ),
        (
            "  runner: openai-chat\n  layout: chat\n",
            "  runner: http\n  layout: chat\n",
            "page.layout",
            "runner: http 只能用 layout: studio 或 simple",
        ),
        (
            "  inputs:\n",
            "  modes:\n    - {id: a, label: A}\n    - {id: b, label: B}\n  inputs:\n",
            "page.modes",
            "对话页只能有一个方式",
        ),
        ("{id: style, type: select, options: [a, b]}", "{id: style, type: seed}", "page.inputs[1].type", "对话页的参数只能用 text、textarea、number、toggle、select 和 note"),
        ("{id: style, type: select, options: [a, b]}", "{id: style, type: images}", "page.inputs[1].type", "对话页的参数只能用"),
        ("  actions:\n", "    - {id: sys, type: textarea, prompt: true}\n  actions:\n", "page.inputs[2].prompt", "对话页的输入框是自带的，参数里不能写 prompt: true"),
        ("  actions:\n", "  outputs:\n    - {id: image, type: image}\n  actions:\n", "page.outputs", "对话页的输出只能是一个 text"),
        (
            "  actions:\n",
            "  outputs:\n    - {id: a, type: text}\n    - {id: b, type: text}\n  actions:\n",
            "page.outputs",
            "对话页的输出只能是一个 text",
        ),
        ("  actions:\n", "  lists:\n    a: {models: loras}\n  actions:\n", "page.lists", "对话页不用 lists"),
        ("  actions:\n", "  paste_mode: a\n  actions:\n", "page.paste_mode", "对话页不用 paste_mode"),
        ("  actions:\n", "  progress:\n    stages: {A: 采样}\n  actions:\n", "page.progress", "对话页不用 progress"),
        ("  actions:\n", "  migrate: moss-gen\n  actions:\n", "page.migrate", "对话页不用 migrate"),
        ("  actions:\n", "  submit:\n    label: 发送\n  actions:\n", "page.submit", "对话页不用 submit"),
        (
            "{do: send, label: 拿去对话}",
            "{do: send, label: 拿去对话, mode: a, input: b}",
            "page.actions[0]",
            "对话页的 send 不写 mode 和 input：图片放进输入框",
        ),
        ("{do: send, label: 拿去对话}", "{do: copy, label: 复制}", "page.actions[0].do", "对话页的按钮只能是 send"),
        ("    max_images: 8\n", "    max_images: 17\n", "page.chat.max_images", "1～16"),
        ("    max_images: 8\n", "    max_images: 8\n    max_image_mb: 51\n", "page.chat.max_image_mb", "1～50"),
        ("    placeholder: 输入消息\n", "    placeholder: \"\"\n", "page.chat.placeholder", "不能为空"),
        ("  layout: chat\n", "  layout: chat\n  build: build.py\n", "page.build", ".js"),
    ];

    #[test]
    fn each_chat_rule_is_reported_where_it_is() {
        for &(from, to, path, msg) in CHAT_BAD {
            let found = problems_of(&chat_with(from, to));
            assert!(
                found.iter().any(|(p, m)| p == path && m.contains(msg)),
                "{from:?} -> {to:?}: expected {path}: …{msg}…, got {found:?}"
            );
        }
    }

    #[test]
    fn a_chat_page_needs_api_in_the_same_plugin_yaml() {
        let text = format!("{HEAD}{CHAT_PAGE}");
        let found = problems_of(&text);
        assert!(
            found.iter().any(|(p, m)| p == "page.runner" && m.contains("runner: openai-chat 要和 api: {kind: openai-chat} 一起写")),
            "{found:?}"
        );
    }

    /// plugins/llama-chat/plugin.yaml as the built-in file writes it (comments left out; the one
    /// value with `: ` in it single-quoted).
    const CHAT_PLUGIN: &str = r##"id: llama-chat
name: 对话模型
version: 1.0.0
kind: chat
description: |
  用 llama.cpp（llama-server）运行 GGUF 语言模型。
author: ""
gpu: required
vram_gb: 8
tokens: [huggingface]
settings:
  - id: model_url
    type: text
    label: 模型链接
    help: GGUF 文件的链接
    required: true
    pattern: '^https://\S+\.gguf(\?\S*)?$'
    pattern_message: 要填 https 开头、.gguf 结尾的链接
  - id: mmproj_url
    type: text
    label: 看图用的 mmproj 文件链接
    pattern: '^https://\S+\.gguf(\?\S*)?$'
    pattern_message: 要填 https 开头、.gguf 结尾的链接
  - id: model_name
    type: text
    label: 模型名
    pattern: '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$'
    pattern_message: '只能用字母、数字和 . _ - : /，最多 64 个字符'
  - id: context
    type: number
    label: 上下文长度
    default: 0
    min: 0
    max: 1048576
    step: 1
  - id: parallel
    type: number
    label: 同时回答几个请求
    default: 0
    min: 0
    max: 16
    step: 1
  - id: extra_args
    type: text
    label: llama-server 额外参数
    default: ""
machine:
  setup: python3 setup.py
  start: python3 start.py
  health: /health
  ready_timeout: 1800
  restart: true
  stop_timeout: 20
  env:
    LLAMA_CPP_TAG: b13171
    LLAMA_CPP_REPO: https://github.com/ggml-org/llama.cpp
syncs:
  - name: bin
    path: bin-cache
    mode: shared
    restore: setup
    max_file_mb: 1024
    exclude: ["*.tmp"]
api:
  kind: openai-chat
  path: /v1
  caps: llamacpp
  model_setting: model_name
  image_max_px: 1536
page:
  runner: openai-chat
  layout: chat
  title: 对话
  build: build.js
  deploy_hint: 每种显卡第一次部署要在机器上编译 llama.cpp
  chat:
    placeholder: 输入消息：Enter 发送，Shift+Enter 换行
    max_images: 8
  inputs:
    - id: custom
      type: toggle
      label: 自己设定采样参数（不勾时用模型和 llama.cpp 的默认值）
    - {id: temperature, type: number, label: 温度, when: {custom: true}, min: 0, max: 2, step: 0.05, default: 0.7,
       display: slider, digits: 2, ends: [稳定, 多变]}
    - {id: top_p, type: number, label: Top-p, when: {custom: true}, min: 0, max: 1, step: 0.01, default: 0.95, group: samp}
    - {id: top_k, type: number, label: Top-k, when: {custom: true}, min: 0, max: 200, step: 1, default: 40, group: samp}
    - {id: max_tokens, type: number, label: 最多生成多少 token, when: {custom: true}, min: 0, max: 262144, step: 1, default: 0,
       help: 0 = 不限：到模型自己停下或上下文用完}
  groups:
    samp: {columns: 2}
  reset:
    label: 恢复默认参数
  actions:
    - {do: send, label: 拿去对话}
"##;

    #[test]
    fn chat_plugin_from_design_passes() {
        let (m, problems) = check_manifest(CHAT_PLUGIN, Some("llama-chat"));
        assert!(problems.is_empty(), "{problems:?}");
        let m = m.expect("reads");
        assert!(m.spec.is_some());
        assert_eq!(m.api.as_ref().map(|a| a.image_max_px()), Some(1536));
    }

    /// The chat plugin the panel ships passes, page included.
    #[test]
    fn the_builtin_chat_plugin_passes() {
        let (m, problems) = check_manifest(include_str!("../plugins/llama-chat/plugin.yaml"), Some("llama-chat"));
        assert!(problems.is_empty(), "{problems:?}");
        assert!(m.and_then(|m| m.spec).is_some(), "the page reads");
    }

    /// The speech plugin the panel ships passes, page included.
    #[test]
    fn the_builtin_tts_plugin_passes() {
        let (m, problems) = check_manifest(include_str!("../plugins/tts/plugin.yaml"), Some("tts"));
        assert!(problems.is_empty(), "{problems:?}");
        assert!(m.and_then(|m| m.spec).is_some(), "the page reads");
    }

    // ---------- stage 4: http runner, audio, layout simple ----------

    /// plugin.yaml outside `page:` for a speech plugin that is still a placeholder.
    const TTS_HEAD: &str = r##"id: tts-test
name: 语音合成
version: 0.1.0
kind: speech
placeholder: 还没有接模型
gpu: required
machine:
  start: python3 server.py
  health: /health
syncs:
  - {name: voices, path: voices, mode: uploads, kinds: [audio]}
  - {name: output, path: output, mode: outputs}
"##;

    /// Based on plugins/tts/plugin.yaml, shortened.
    const TTS_PAGE: &str = r##"page:
  runner: http
  layout: simple
  build: build.js
  title: 语音合成
  lists:
    voices: {get: /voices, pick: name}
  http:
    view: /files/{file}
  modes:
    - id: speak
      label: 配音
  inputs:
    - id: text
      type: textarea
      label: 要读的文字
      prompt: true
      rows: 8
      maxlength: 20000
      required: 先写要读的文字
    - id: voice
      type: audio
      label: 参考音色
      max: 1
      max_mb: 50
      accept: [wav, mp3, flac, ogg, m4a, opus, aac]
      library: true
      record: true
      max_seconds: 30
      required: 先选一个参考音色
    - {id: emotion, type: select, default: none, options: [none, audio]}
    - {id: emo_audio, type: audio, when: {emotion: audio}, max: 1, max_mb: 50, library: true, record: true, max_seconds: 30}
    - {id: preset, type: select, options: {list: voices}}
    - {id: speed, type: number, label: 语速, display: slider, min: 0.5, max: 2, step: 0.05, digits: 2, default: 1, ends: [慢, 快]}
  outputs:
    - {id: audio, type: audio, label: 声音, pending: true}
  actions:
    - {do: reuse, label: 复用参数}
    - {do: copy, label: 复制文字}
    - {do: send, label: 用作参考音色, mode: speak, input: voice}
  reset:
    keep: [text, voice]
"##;

    fn tts_with(from: &str, to: &str) -> String {
        assert_eq!(TTS_PAGE.matches(from).count(), 1, "{from:?} must occur once in TTS_PAGE");
        format!("{TTS_HEAD}{}", TTS_PAGE.replacen(from, to, 1))
    }

    #[test]
    fn a_stage_4_page_passes() {
        let text = format!("{TTS_HEAD}{TTS_PAGE}");
        let found = problems_of(&text);
        assert!(found.is_empty(), "{found:?}");
        let (m, _) = check_manifest(&text, None);
        let m = m.expect("reads");
        assert_eq!(m.placeholder.as_deref(), Some("还没有接模型"));
        let spec = m.spec.expect("the page reads");
        assert_eq!(build_file(&spec), Some("build.js"));
        assert_eq!(spec.http.and_then(|h| h.view).as_deref(), Some("/files/{file}"));
        // a simple page with comfyui is fine too
        let found = problems_of(&page(&BASE.replacen("  build: build.js\n", "  build: build.js\n  layout: simple\n", 1)));
        assert!(found.is_empty(), "{found:?}");
    }

    const TTS_BAD: &[(&str, &str, &str, &str)] = &[
        ("  runner: http\n", "  runner: comfyui\n", "page.http", "http 只用于 runner: http"),
        ("  runner: http\n", "  runner: comfyui\n", "page.lists.voices", "列表 {get, pick} 只用于 runner: http"),
        ("  layout: simple\n", "  layout: chat\n", "page.layout", "runner: http 只能用 layout: studio 或 simple"),
        ("    view: /files/{file}\n", "    view: files/{file}\n", "page.http.view", "http.view 要以 / 开头，并且有一个 {file}"),
        ("    view: /files/{file}\n", "    view: /files/x\n", "page.http.view", "并且有一个 {file}"),
        ("    view: /files/{file}\n", "    view: /{file}/{file}\n", "page.http.view", "并且有一个 {file}"),
        ("    view: /files/{file}\n", "    view: /a/../{file}\n", "page.http.view", "并且有一个 {file}"),
        ("{get: /voices, pick: name}", "{get: voices, pick: name}", "page.lists.voices.get", "get 要是服务上的路径，以 / 开头"),
        ("{get: /voices, pick: name}", "{get: 'http://h/voices'}", "page.lists.voices.get", "get 要是服务上的路径，以 / 开头"),
        ("{get: /voices, pick: name}", "{get: '//h/voices'}", "page.lists.voices.get", "get 要是服务上的路径，以 / 开头"),
        ("{get: /voices, pick: name}", "{get: /a/../b}", "page.lists.voices.get", "get 要是服务上的路径，以 / 开头"),
        ("{get: /voices, pick: name}", "{get: /voices, pick: 9x}", "page.lists.voices.pick", "pick 只能用"),
        ("{get: /voices, pick: name}", "{get: /voices, models: loras}", "page.lists.voices", "列表要写成"),
        ("{get: /voices, pick: name}", "{models: loras, pick: name}", "page.lists.voices.pick", "pick 要和 get 一起写"),
        ("      max: 1\n      max_mb: 50\n      accept", "      max: 9\n      max_mb: 50\n      accept", "page.inputs[1].max", "1～8"),
        ("      max_mb: 50\n      accept", "      max_mb: 201\n      accept", "page.inputs[1].max_mb", "1～200"),
        ("[wav, mp3,", "[wav, png,", "page.inputs[1].accept[1]", "accept 只能是 wav、mp3、flac、ogg、m4a、opus、aac"),
        ("      max_seconds: 30\n", "      max_seconds: 601\n", "page.inputs[1].max_seconds", "max_seconds 要在 1～600 之间"),
        ("  outputs:\n", "    - {id: pic, type: images, record: true}\n  outputs:\n", "page.inputs[6].record", "record 只用于 audio 类型"),
        ("when: {emotion: audio}", "when: {voice: true}", "page.inputs[3].when.voice", "audio 类型"),
        ("mode: speak, input: voice}", "mode: speak, input: text}", "page.actions[2].input", "不是图片输入项"),
        ("{id: speed, type: number,", "{id: speed, type: boxes,", "page.inputs[5].type", "boxes 类型要到以后的阶段才支持"),
    ];

    #[test]
    fn each_stage_4_rule_is_reported_where_it_is() {
        for &(from, to, path, msg) in TTS_BAD {
            let found = problems_of(&tts_with(from, to));
            assert!(
                found.iter().any(|(p, m)| p == path && m.contains(msg)),
                "{from:?} -> {to:?}: expected {path}: …{msg}…, got {found:?}"
            );
        }
    }

    #[test]
    fn runner_http_needs_machine_start_and_a_build_file() {
        let without_start = format!("{}{TTS_PAGE}", TTS_HEAD.replacen("  start: python3 server.py\n", "", 1));
        let found = problems_of(&without_start);
        assert!(
            found.iter().any(|(p, m)| p == "page.runner" && m.contains("runner: http 要有 machine.start（页面要和服务说话）")),
            "{found:?}"
        );
        // build is required: without the key the default build.js is expected
        let (m, _) = check_manifest(&tts_with("  build: build.js\n", ""), None);
        assert_eq!(m.and_then(|m| m.spec).as_ref().and_then(build_file), Some("build.js"));
    }
}
