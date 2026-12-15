//! Installed plugin registry and panel views. File changes reload the registry here;
//! deployment code is responsible for notifying instances after a successful change.

use std::{collections::{BTreeMap, HashMap}, sync::Arc};

use serde_json::{json, Value};

use crate::{auth, config::PluginConfig, state::AppState};

mod archive;
mod builtin;
mod editor;
mod manifest;
mod models;
mod packages;
mod planning;
mod settings;
mod validate;

pub use archive::*;
pub use builtin::*;
pub use editor::*;
pub use manifest::*;
pub use models::{add_model, backfill_triggers, remove_model};
pub use packages::{package_signature, plugins_root, shared_dir, Installed};
pub use planning::*;
pub use settings::{put_settings, put_tokens, settings_now, tokens_view};
pub use validate::{check_manifest, check_rel_path, problems_error, valid_id, valid_short, Problem};
pub(crate) use validate::translate;

use packages::load_dir;
use settings::{schema, settings_view};

/// The `api:` of an installed plugin, when its plugin.yaml reads and has one.
pub fn api_of(inst: &Installed) -> Option<&Api> {
    inst.manifest.as_ref()?.api.as_ref()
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
pub fn overview(app: &AppState, agent_version: &str) -> Value {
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
        "agent_version": agent_version,
        "plugins": plugins,
        "dismissed": dismissed,
        "tokens": tokens_view(app),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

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
}
