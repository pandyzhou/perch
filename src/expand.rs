//! Prompt expansion, the 扩写 button of a plugin page (docs/architecture.md): the instruction of the
//! 设置 tab, and the outside model that follows it, over OpenAI Chat Completions or Anthropic Messages.
//! A machine's own model expands through the plugin's build.js (`expand`) with the same instruction.

use std::time::Duration;

use serde_json::{json, Value};

use crate::{
    config::{ExpandSettings, Settings},
    state::AppState,
};

/// The instruction when the 设置 tab has none: the prompt-enhancement system prompt of ComfyUI's
/// official MOSS-Image template, verbatim.
pub const DEFAULT_SYSTEM: &str = include_str!("expand_system.txt");

/// Anthropic's Messages API wants a limit; OpenAI's newer models refuse `max_tokens`, so it is left out there.
const ANTHROPIC_MAX_TOKENS: u32 = 4096;
/// The outside model gets this long.
const TIMEOUT: Duration = Duration::from_secs(180);
/// A prompt this long at most.
pub const MAX_PROMPT_CHARS: usize = 20_000;
/// An instruction this long at most.
pub const MAX_SYSTEM_CHARS: usize = 64 * 1024;

/// "anthropic", else "openai".
fn kind_of(s: &ExpandSettings) -> &'static str {
    if s.kind == "anthropic" {
        "anthropic"
    } else {
        "openai"
    }
}

/// The instruction in use: the 设置 tab's, else the default.
pub fn system_of(s: &ExpandSettings) -> &str {
    if s.system.trim().is_empty() {
        DEFAULT_SYSTEM
    } else {
        &s.system
    }
}

/// Whether an outside model is set up: its address, model and key.
pub fn configured(s: &ExpandSettings) -> bool {
    !s.base_url.trim().is_empty() && !s.model.trim().is_empty() && !s.api_key.trim().is_empty()
}

/// The settings as a page sees them: of the key only whether it is set and its last characters.
pub fn settings_view(s: &Settings) -> Value {
    let e = &s.expand;
    let key: Vec<char> = e.api_key.trim().chars().collect();
    let tail: String = if key.len() > 8 { key[key.len() - 4..].iter().collect() } else { String::new() };
    json!({
        "auto_keep": s.auto_keep,
        "expand": {
            "kind": kind_of(e),
            "base_url": e.base_url,
            "model": e.model,
            "key_set": !key.is_empty(),
            "key_tail": tail,
            "configured": configured(e),
            "system": e.system,
            "system_default": DEFAULT_SYSTEM,
        }
    })
}

/// A change of the 扩写 settings from the 设置 tab: what is left out keeps its value; `api_key` ""
/// takes the key away.
#[derive(serde::Deserialize, Default)]
pub struct Change {
    pub kind: Option<String>,
    pub base_url: Option<String>,
    pub model: Option<String>,
    pub api_key: Option<String>,
    pub system: Option<String>,
}

/// Apply a change, checked.
pub fn apply(e: &mut ExpandSettings, c: Change) -> Result<(), String> {
    if let Some(k) = c.kind {
        let k = k.trim().to_lowercase();
        if k != "openai" && k != "anthropic" {
            return Err("接口只能是 OpenAI 兼容（openai）或 Anthropic（anthropic）".into());
        }
        e.kind = k;
    }
    if let Some(u) = c.base_url {
        let u = u.trim().trim_end_matches('/').to_string();
        if !u.is_empty() && !(u.starts_with("http://") || u.starts_with("https://")) {
            return Err("接口地址要以 http:// 或 https:// 开头".into());
        }
        e.base_url = u;
    }
    if let Some(m) = c.model {
        let m = m.trim().to_string();
        if m.chars().count() > 200 {
            return Err("模型名太长了".into());
        }
        e.model = m;
    }
    if let Some(k) = c.api_key {
        e.api_key = k.trim().to_string();
    }
    if let Some(s) = c.system {
        if s.chars().count() > MAX_SYSTEM_CHARS {
            return Err("扩写要求太长了（最多 65536 个字符）".into());
        }
        // the default stays "the default", so that a newer default reaches this panel too
        e.system = if s.trim() == DEFAULT_SYSTEM.trim() { String::new() } else { s };
    }
    Ok(())
}

/// The request to the outside model: (url, headers, body).
fn request(s: &ExpandSettings, prompt: &str) -> (String, Vec<(&'static str, String)>, Value) {
    let base = s.base_url.trim().trim_end_matches('/');
    let system = system_of(s);
    let model = s.model.trim();
    if kind_of(s) == "anthropic" {
        // the address may be given with or without /v1
        let url = if base.ends_with("/v1") { format!("{base}/messages") } else { format!("{base}/v1/messages") };
        let headers = vec![("x-api-key", s.api_key.trim().to_string()), ("anthropic-version", "2023-06-01".to_string())];
        let body = json!({
            "model": model, "max_tokens": ANTHROPIC_MAX_TOKENS, "system": system,
            "messages": [{ "role": "user", "content": prompt }]
        });
        (url, headers, body)
    } else {
        let url = format!("{base}/chat/completions");
        let headers = vec![("authorization", format!("Bearer {}", s.api_key.trim()))];
        let body = json!({
            "model": model, "stream": false,
            "messages": [{ "role": "system", "content": system }, { "role": "user", "content": prompt }]
        });
        (url, headers, body)
    }
}

/// The text of the outside model's answer, without a reasoning model's <think> block.
fn answer_text(kind: &str, v: &Value) -> Option<String> {
    let joined = |parts: &[Value]| -> String {
        parts
            .iter()
            .filter(|p| p.get("type").and_then(Value::as_str).is_none_or(|t| t == "text"))
            .filter_map(|p| p.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("")
    };
    let text = if kind == "anthropic" {
        joined(v.get("content")?.as_array()?)
    } else {
        match v.get("choices")?.get(0)?.get("message")?.get("content")? {
            Value::String(s) => s.clone(),
            // some services answer in parts
            Value::Array(parts) => joined(parts),
            _ => return None,
        }
    };
    let text = crate::chat::strip_think(&text).trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// What a refusing service said: its error message, else the start of its answer.
fn error_text(status: u16, body: &str) -> String {
    let said = serde_json::from_str::<Value>(body).ok().and_then(|v| {
        let e = v.get("error")?;
        e.get("message").and_then(Value::as_str).map(str::to_string).or_else(|| e.as_str().map(str::to_string))
    });
    let detail = said.unwrap_or_else(|| crate::colab::truncate(body.trim(), 300));
    format!("外部模型返回 HTTP {status}：{detail}")
}

/// Expand a prompt with the outside model of the 设置 tab.
pub async fn expand(app: &AppState, prompt: &str) -> Result<String, String> {
    let s = app.settings().expand;
    if !configured(&s) {
        return Err("还没有配置外部模型：到「设置」里填好接口地址、模型名和密钥".into());
    }
    let (url, headers, body) = request(&s, prompt);
    let mut req = app
        .http
        .post(&url)
        .timeout(TIMEOUT)
        .header("content-type", "application/json")
        .body(body.to_string());
    for (k, v) in headers {
        req = req.header(k, v);
    }
    let resp = req.send().await.map_err(|e| {
        if e.is_timeout() {
            format!("外部模型 {} 秒内没有回答", TIMEOUT.as_secs())
        } else {
            format!("连不上外部模型：{e}")
        }
    })?;
    let status = resp.status().as_u16();
    let text = resp.text().await.map_err(|e| format!("读外部模型的回答失败：{e}"))?;
    if !(200..300).contains(&status) {
        return Err(error_text(status, &text));
    }
    let v: Value = serde_json::from_str(&text).map_err(|_| "外部模型的回答不是 JSON".to_string())?;
    answer_text(kind_of(&s), &v).ok_or_else(|| "外部模型没有返回文字".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(kind: &str, base: &str) -> ExpandSettings {
        ExpandSettings {
            kind: kind.into(),
            base_url: base.into(),
            model: " m1 ".into(),
            api_key: " sk-secret-0123456789 ".into(),
            system: String::new(),
        }
    }

    #[test]
    fn the_default_instruction_is_the_official_template() {
        assert!(DEFAULT_SYSTEM.starts_with("You are a prompt engineer for an image generation model."));
        assert!(DEFAULT_SYSTEM.trim_end().ends_with("never invent coordinates."));
        let mut s = settings("openai", "https://x");
        assert_eq!(system_of(&s), DEFAULT_SYSTEM);
        s.system = "  ".into();
        assert_eq!(system_of(&s), DEFAULT_SYSTEM);
        s.system = "扩写成中文".into();
        assert_eq!(system_of(&s), "扩写成中文");
    }

    #[test]
    fn openai_requests() {
        let (url, headers, body) = request(&settings("openai", "https://api.deepseek.com/v1/"), "一只猫");
        assert_eq!(url, "https://api.deepseek.com/v1/chat/completions");
        assert_eq!(headers, vec![("authorization", "Bearer sk-secret-0123456789".to_string())]);
        assert_eq!(body["model"], "m1");
        assert_eq!(body["messages"][0], json!({ "role": "system", "content": DEFAULT_SYSTEM }));
        assert_eq!(body["messages"][1], json!({ "role": "user", "content": "一只猫" }));
        assert!(body.get("max_tokens").is_none());
        // an unknown kind is OpenAI's
        assert_eq!(request(&settings("", "https://x/v1"), "p").0, "https://x/v1/chat/completions");
    }

    #[test]
    fn anthropic_requests() {
        for base in ["https://api.anthropic.com", "https://api.anthropic.com/", "https://api.anthropic.com/v1"] {
            assert_eq!(request(&settings("anthropic", base), "p").0, "https://api.anthropic.com/v1/messages");
        }
        let (_, headers, body) = request(&settings("anthropic", "https://api.anthropic.com"), "一只猫");
        assert!(headers.contains(&("x-api-key", "sk-secret-0123456789".to_string())));
        assert!(headers.contains(&("anthropic-version", "2023-06-01".to_string())));
        assert_eq!(body["system"], DEFAULT_SYSTEM);
        assert_eq!(body["max_tokens"], ANTHROPIC_MAX_TOKENS);
        assert_eq!(body["messages"], json!([{ "role": "user", "content": "一只猫" }]));
    }

    #[test]
    fn answers() {
        let o = json!({ "choices": [{ "message": { "role": "assistant", "content": "<think>hm</think>\n\n A cat on a sill. " } }] });
        assert_eq!(answer_text("openai", &o).as_deref(), Some("A cat on a sill."));
        let parts = json!({ "choices": [{ "message": { "content": [{ "type": "text", "text": "A " }, { "type": "text", "text": "cat" }] } }] });
        assert_eq!(answer_text("openai", &parts).as_deref(), Some("A cat"));
        let a = json!({ "content": [{ "type": "thinking", "thinking": "x" }, { "type": "text", "text": "A dog." }] });
        assert_eq!(answer_text("anthropic", &a).as_deref(), Some("A dog."));
        assert_eq!(answer_text("openai", &json!({ "choices": [] })), None);
        assert_eq!(answer_text("openai", &json!({ "choices": [{ "message": { "content": "  " } }] })), None);
        assert_eq!(answer_text("anthropic", &json!({ "content": [] })), None);
    }

    #[test]
    fn refusals() {
        assert_eq!(error_text(401, r#"{"error":{"message":"bad key","type":"auth"}}"#), "外部模型返回 HTTP 401：bad key");
        assert_eq!(error_text(400, r#"{"error":"nope"}"#), "外部模型返回 HTTP 400：nope");
        assert_eq!(error_text(502, " Bad Gateway "), "外部模型返回 HTTP 502：Bad Gateway");
    }

    #[test]
    fn changes_from_the_settings_tab() {
        let mut e = ExpandSettings::default();
        let set = |e: &mut ExpandSettings, c: Change| apply(e, c);
        set(&mut e, Change { kind: Some(" Anthropic ".into()), base_url: Some(" https://api.anthropic.com/ ".into()), model: Some(" m ".into()), api_key: Some(" k ".into()), system: Some("中文".into()) }).unwrap();
        assert_eq!((e.kind.as_str(), e.base_url.as_str(), e.model.as_str(), e.api_key.as_str(), e.system.as_str()), ("anthropic", "https://api.anthropic.com", "m", "k", "中文"));
        // left out: kept; the key "" takes it away; the default instruction is stored as "the default"
        set(&mut e, Change { api_key: Some(String::new()), system: Some(format!("{DEFAULT_SYSTEM}\n")), ..Change::default() }).unwrap();
        assert_eq!((e.model.as_str(), e.api_key.as_str(), e.system.as_str()), ("m", "", ""));
        assert!(set(&mut e, Change { kind: Some("gemini".into()), ..Change::default() }).is_err());
        assert!(set(&mut e, Change { base_url: Some("api.x.com".into()), ..Change::default() }).is_err());
        assert!(set(&mut e, Change { system: Some("x".repeat(MAX_SYSTEM_CHARS + 1)), ..Change::default() }).is_err());
        assert_eq!(e.kind, "anthropic");
    }

    #[test]
    fn a_page_never_sees_the_key() {
        let mut s = Settings { expand: settings("anthropic", "https://api.anthropic.com"), ..Settings::default() };
        let v = settings_view(&s);
        let text = v.to_string();
        assert!(!text.contains("sk-secret"));
        assert_eq!(v["expand"]["key_set"], true);
        assert_eq!(v["expand"]["key_tail"], "6789");
        assert_eq!(v["expand"]["configured"], true);
        assert_eq!(v["expand"]["kind"], "anthropic");
        assert_eq!(v["expand"]["system_default"], DEFAULT_SYSTEM);
        assert_eq!(v["auto_keep"], true);
        // a short key shows nothing of itself
        s.expand.api_key = "short".into();
        assert_eq!(settings_view(&s)["expand"]["key_tail"], "");
        s.expand.api_key = String::new();
        let v = settings_view(&s);
        assert_eq!((v["expand"]["key_set"].as_bool(), v["expand"]["configured"].as_bool()), (Some(false), Some(false)));
    }
}
