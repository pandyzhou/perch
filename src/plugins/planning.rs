//! Resolve deployments and live updates from snapshots. No registry, instance or transport access.

use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::{auth, config::{PluginConfig, Tokens}};
use super::{
    manifest::COMFY_DIR,
    models::{headers_for, model_entries, model_path, resolved_models},
    settings::effective_value, Download, Installed, Manifest, Variant, WebUi, When, COMFY_RUNTIME,
};

fn is_empty_value(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::String(s)) => s.trim().is_empty(),
        Some(Value::Array(a)) => a.is_empty(),
        _ => false,
    }
}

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
pub fn live_part(cfg: &PluginConfig, inst: &Installed) -> Option<Live> {
    let m = inst.manifest.as_ref()?;
    Some(live_of(m, cfg))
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
pub fn plan(cfg: &PluginConfig, inst: &Installed, variant: Option<&str>, label: &str, vram: Option<f64>, nonce: &str) -> Result<Plan, String> {
    let m = inst.valid().ok_or_else(|| format!("插件「{}」的文件有错误，修好后才能部署", inst.name()))?;
    if let Some(ph) = &m.placeholder {
        return Err(format!("「{}」还不能部署：{ph}", m.name));
    }
    if !cfg.enabled {
        return Err(format!("插件「{}」已停用", m.name));
    }
    for s in &m.settings {
        let value = match s.kind.as_str() {
            "secret" => cfg.settings.get(&s.id).cloned(),
            _ => effective_value(s, cfg),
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
    let shared = m.machine.runtime.as_deref() == Some(COMFY_RUNTIME);
    if shared {
        env.insert("COMFY_DIR".into(), json!(COMFY_DIR));
    }
    let mut settings = Map::new();
    let mut secrets = Vec::new();
    for s in &m.settings {
        match s.kind.as_str() {
            "secret" => secrets.push(s.id.clone()),
            "models" => {
                settings.insert(s.id.clone(), Value::Array(resolved_models(s, cfg)));
            }
            kind => {
                if let Some(v) = effective_value(s, cfg) {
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
    let live = live_of(m, cfg);
    let web = m.web_ui.as_ref();
    let mut frozen = json!({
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
    if shared {
        frozen["runtime"] = json!(COMFY_RUNTIME);
        frozen["workflow"] = json!(m.machine.workflow);
    }
    Ok(Plan {
        name: m.name.clone(),
        variant: chosen.map(|v| v.id.clone()).unwrap_or_default(),
        variant_name: chosen.map(Variant::display_name).unwrap_or_default(),
        vram_gb: chosen.map(|v| v.vram_gb).unwrap_or(m.vram_gb),
        package: inst.sig.clone(),
        machine_sig: inst.machine_sig.clone(),
        web_path: if shared { Some("/".into()) } else { web.map(WebUi::start_path) },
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugins::check_manifest;

    fn plugin() -> Installed {
        let (manifest, problems) = check_manifest(
            "id: plan-test
name: 计划测试
kind: other
version: 1.0.0
tokens: [huggingface]
variants:
  - {id: large, when: {min_vram_gb: 24}, vram_gb: 24}
  - {id: small, env: {SIZE: small}}
settings:
  - {id: model, type: text, required: true}
  - {id: enabled, type: bool, default: true, applies: live}
  - {id: key, type: secret, applies: live}
  - {id: weights, type: models, folders: {extra: models/extra}}
downloads:
  - {url: 'https://huggingface.co/example/file', path: file}
  - {url: 'https://example.org/other', path: other}
machine:
  env: {SIZE: large}
",
            Some("plan-test"),
        );
        assert!(problems.is_empty(), "{problems:?}");
        Installed {
            id: "plan-test".into(), dir: Default::default(), manifest, problems,
            sig: "package".into(), machine_sig: "machine".into(), machine_sig_before: "previous".into(),
        }
    }

    #[test]
    fn planning_checks_the_supplied_config_and_machine() {
        let inst = plugin();
        let mut cfg = PluginConfig { enabled: false, ..PluginConfig::default() };
        let resolve = |cfg: &PluginConfig, variant, label| plan(cfg, &inst, variant, label, Some(16.0), "n");
        assert!(matches!(resolve(&cfg, None, "GPU T4"), Err(e) if e.contains("停用")));
        cfg.enabled = true;
        assert!(matches!(resolve(&cfg, None, "GPU T4"), Err(e) if e.contains("model")));
        cfg.settings.insert("model".into(), json!("one"));
        assert!(matches!(resolve(&cfg, None, "CPU"), Err(e) if e.contains("需要 GPU")));
        assert!(matches!(resolve(&cfg, Some("unknown"), "GPU T4"), Err(e) if e.contains("没有变体")));

        let automatic = resolve(&cfg, None, "GPU T4").unwrap();
        assert_eq!(automatic.variant, "small");
        assert_eq!(automatic.machine_sig, inst.machine_sig);
        assert_eq!(automatic.frozen["package"], inst.sig);
        assert_eq!(automatic.frozen["nonce"], "n");
        assert!(automatic.frozen.get("runtime").is_none());
        assert!(automatic.frozen.get("workflow").is_none());
        assert_eq!(automatic.frozen["syncs"], json!([]));
        assert_eq!(automatic.frozen["env"]["SIZE"], "small");
        assert_eq!(automatic.frozen["env"]["CG_SET_ENABLED"], "1");
        // Low VRAM is a warning, not a reason to refuse an explicit choice.
        let explicit = resolve(&cfg, Some("large"), "GPU T4").unwrap();
        assert_eq!(explicit.variant, "large");
        assert_eq!(explicit.frozen["env"]["SIZE"], "large");
    }

    #[test]
    fn shared_runtime_freezes_the_same_folders_as_moss_without_copying_its_state() {
        let resolve = |text: &str| {
            let (manifest, problems) = check_manifest(text, None);
            assert!(problems.is_empty(), "{problems:?}");
            let mut inst = plugin();
            inst.id = manifest.as_ref().unwrap().id.clone();
            inst.manifest = manifest;
            plan(&PluginConfig::default(), &inst, None, "GPU L4", Some(24.0), "deploy").unwrap()
        };
        let minimal = resolve("id: shared-test\nname: Test\nversion: 1.0.0\nkind: other\nmachine: {runtime: comfyui, workflow: a/b.json}");
        let cfg = &minimal.frozen;
        assert_eq!(cfg["runtime"], COMFY_RUNTIME);
        assert_eq!(cfg["workflow"], "a/b.json");
        assert!(cfg["start"].is_null());
        assert_eq!(cfg["env"]["COMFY_DIR"], COMFY_DIR);
        assert_eq!(minimal.web_path.as_deref(), Some("/"));
        let syncs = cfg["syncs"].as_array().unwrap();
        assert_eq!(syncs.len(), 3);
        assert_eq!(syncs[0]["path"], "${COMFY_DIR}/user/default");
        assert_eq!(syncs[0]["mode"], "shared");
        assert_eq!(syncs[1]["kinds"], json!(["image", "audio", "video"]));
        assert_eq!(syncs[2]["max_file"], 1024 << 20);
        let moss = resolve(include_str!("../../plugins/moss-image/plugin.yaml"));
        assert_eq!(moss.frozen["workflow"], "MOSS-Image_T2I.json");
        let declared = moss.frozen["syncs"].as_array().unwrap();
        assert_eq!(declared.len(), 4);
        assert!(syncs.iter().all(|s| declared.contains(s)));
        assert!(declared.iter().any(|s| s["name"] == "state" && s["restore"] == "setup"));
    }

    #[test]
    fn basalt_needs_no_settings_and_downloads_only_the_selected_pack() {
        let (manifest, problems) = check_manifest(include_str!("../../plugins/basalt-chat/plugin.yaml"), Some("basalt-chat"));
        assert!(problems.is_empty(), "{problems:?}");
        let mut inst = plugin();
        inst.id = "basalt-chat".into();
        inst.manifest = manifest;
        let m = inst.valid().unwrap();
        assert!(m.spec.is_some());
        let api = m.api.as_ref().unwrap();
        assert_eq!((api.kind.as_str(), api.path(), api.caps()), ("openai-chat", "/v1", "llamacpp"));
        assert!(api.expose());
        let mut cfg = PluginConfig::default();
        let resolve = |cfg: &PluginConfig, variant| plan(cfg, &inst, variant, "GPU G4", Some(96.0), "deploy").unwrap().frozen;
        let default = resolve(&cfg, None);
        assert_eq!(default["health"], "/props");
        assert_eq!(default["settings"]["model_name"], "Qwen4-35B-A3B");
        assert_eq!(default["settings"]["context"], 1048576);
        assert_eq!(default["settings"]["parallel"], 4);
        assert_eq!(default["settings"]["cache_gib"], 64);
        assert_eq!(default["settings"]["cache_slots"], 64);
        assert_eq!(default["settings"]["vision"], true);
        cfg.settings.insert("cache_gib".into(), json!(0));
        cfg.settings.insert("vision".into(), json!(false));
        let small = resolve(&cfg, Some("nvfp4"));
        assert_eq!(small["settings"]["cache_gib"], 0);
        assert_eq!(small["settings"]["vision"], false);
        for (deployment, variant, size) in [(default, "mxfp8", 61_871_688_510_u64), (small, "nvfp4", 34_384_266_513)] {
            assert_eq!(deployment["variant"], variant);
            let downloads = deployment["downloads"].as_array().unwrap();
            assert_eq!(downloads.len(), 1);
            let file = deployment["env"]["MODEL_FILE"].as_str().unwrap();
            assert_eq!(file, format!("Qwen4-35B-A3B-{}.basalt", variant.to_uppercase()));
            assert!(downloads[0]["url"].as_str().unwrap().ends_with(file));
            assert_eq!(downloads[0]["path"], "models/${MODEL_FILE}");
            assert_eq!(downloads[0]["size"], size);
            assert_eq!(downloads[0]["sha256"].as_str().unwrap().len(), 64);
        }
    }

    #[test]
    fn live_updates_preserve_the_deployment_and_only_wire_injects_secrets() {
        let inst = plugin();
        let mut cfg = PluginConfig::default();
        cfg.settings.insert("model".into(), json!("first"));
        cfg.settings.insert("key".into(), json!("initial-secret"));
        let mut p = plan(&cfg, &inst, None, "GPU L4", Some(24.0), "initial").unwrap();
        assert_eq!(p.variant, "large");
        assert!(!p.frozen.to_string().contains("initial-secret"));
        let original_sig = p.frozen["live"]["sig"].clone();
        cfg.settings.insert("key".into(), json!("updated-secret"));
        apply_live(&mut p.frozen, &live_part(&cfg, &inst).unwrap());
        assert_ne!(p.frozen["live"]["sig"], original_sig);
        cfg.settings.insert("model".into(), json!("second"));
        cfg.settings.insert("enabled".into(), json!(false));
        cfg.settings.insert("weights".into(), json!([{
            "id": "extra", "filename": "model.bin", "folder": "extra", "url": "https://civitai.com/model"
        }]));
        apply_live(&mut p.frozen, &live_part(&cfg, &inst).unwrap());
        assert_eq!(p.frozen["settings"]["model"], "first");
        assert_eq!(p.frozen["settings"]["enabled"], false);
        assert_eq!(p.frozen["settings"]["weights"][0]["path"], "models/extra/model.bin");
        assert_eq!(p.frozen["nonce"], "initial");
        let tokens = Tokens { huggingface: "hf-token".into(), civitai: "undeclared-token".into() };
        let sent = wire(&p.frozen, &p.tokens, &p.secrets, &cfg.settings, &tokens);
        assert_eq!(sent["settings"]["key"], "updated-secret");
        assert_eq!(sent["env"]["HF_TOKEN"], "hf-token");
        assert_eq!(sent["downloads"][0]["headers"]["Authorization"], "Bearer hf-token");
        assert_eq!(sent["downloads"][1]["headers"], json!({}));
        assert_eq!(sent["live"]["models"][0]["headers"], json!({}));
        assert!(!sent.to_string().contains("undeclared-token"));
        assert!(!p.frozen.to_string().contains("updated-secret"));
        assert!(!p.frozen.to_string().contains("hf-token"));
    }
}
