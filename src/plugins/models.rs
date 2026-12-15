//! Download sites and extra models: link resolution, settings entries and machine paths.

use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
    time::Duration,
};

use serde_json::{json, Value};

use crate::{auth, config::{ExtraModel, PluginConfig}, state::AppState};
use super::{all, get, push, Manifest, Setting};

const MAX_MODELS: usize = 50;

fn host_of(url: &str) -> String {
    reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_ascii_lowercase)).unwrap_or_default()
}

fn is_civitai(host: &str) -> bool {
    host == "civitai.com" || host.ends_with(".civitai.com")
}

/// The Authorization header for a download, when the plugin declares the token of its site.
pub(super) fn headers_for(url: &str, hf: Option<&str>, civitai: Option<&str>) -> Value {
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

pub(super) fn model_entries(s: &Setting, cfg: &PluginConfig) -> Vec<ExtraModel> {
    cfg.settings
        .get(&s.id)
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect())
        .unwrap_or_default()
}

/// Where an extra model goes on the machine (`${…}` still in it).
pub(super) fn model_path(s: &Setting, e: &ExtraModel) -> Option<String> {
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
pub(super) fn resolved_models(s: &Setting, cfg: &PluginConfig) -> Vec<Value> {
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
