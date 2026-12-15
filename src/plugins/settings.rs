//! Effective setting values, the masked panel view, and changes to settings and download tokens.

use serde_json::{json, Map, Value};

use crate::{config::PluginConfig, state::AppState};
use super::{get, validate::{scalar_text, select_options}, Manifest, Setting};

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
pub(super) fn effective_value(s: &Setting, cfg: &PluginConfig) -> Option<Value> {
    cfg.settings
        .get(&s.id)
        .filter(|v| type_ok(s, v))
        .cloned()
        .or_else(|| s.default.clone().filter(|v| type_ok(s, v)))
}

pub(super) fn schema(m: &Manifest) -> Vec<Value> {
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
pub(super) fn settings_view(m: &Manifest, cfg: &PluginConfig) -> Map<String, Value> {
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
