//! Webhook notifications (shared by all accounts).

use chrono::{FixedOffset, Utc};

use crate::state::{Acct, AppState, HeldSession};

/// Offset used for `{{time}}`, from TZ_OFFSET_HOURS (default +8).
fn now_string() -> String {
    let hours: i32 = std::env::var("TZ_OFFSET_HOURS")
        .ok()
        .and_then(|s| s.trim().parse().ok())
        .filter(|h: &i32| (-12..=14).contains(h))
        .unwrap_or(8);
    let offset = FixedOffset::east_opt(hours * 3600).unwrap_or_else(|| FixedOffset::east_opt(0).unwrap());
    Utc::now().with_timezone(&offset).format("%Y-%m-%d %H:%M:%S %:z").to_string()
}

fn json_escape(v: &str) -> String {
    let quoted = serde_json::to_string(v).unwrap_or_default();
    quoted[1..quoted.len() - 1].to_string()
}

fn url_encode(v: &str) -> String {
    let mut out = String::new();
    for b in v.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn render(template: &str, vars: &[(&str, String)], encode: fn(&str) -> String) -> String {
    let mut s = template.to_string();
    for (k, v) in vars {
        s = s.replace(&format!("{{{{{k}}}}}"), &encode(v));
    }
    s
}

/// Fire-and-forget: send the webhook in the background if enabled for this event.
pub fn fire(acct: &Acct, event: &str, message: &str, held: Option<HeldSession>) {
    let wh = acct.app.webhook();
    if !wh.enabled {
        return;
    }
    let wanted = match event {
        "success" => wh.on_success,
        "lost" => wh.on_lost,
        "auth_error" => wh.on_auth_error,
        _ => true,
    };
    if !wanted {
        return;
    }
    let acct = acct.clone();
    let event = event.to_string();
    let message = message.to_string();
    tokio::spawn(async move {
        let account = acct.name();
        match send(&acct.app, &account, &event, &message, held.as_ref()).await {
            Ok(code) => acct.log("info", format!("Webhook 已发送（{event}），HTTP {code}")),
            Err(e) => acct.log("warn", format!("Webhook 发送失败（{event}）：{e}")),
        }
    });
}

/// Send the webhook now; returns the HTTP status code.
pub async fn send(
    app: &AppState,
    account: &str,
    event: &str,
    message: &str,
    held: Option<&HeldSession>,
) -> Result<u16, String> {
    let wh = app.webhook();
    if wh.url.trim().is_empty() {
        return Err("未配置 Webhook URL".into());
    }
    let full_message = if account.is_empty() { message.to_string() } else { format!("[{account}] {message}") };
    let vars: Vec<(&str, String)> = vec![
        ("event", event.to_string()),
        ("account", account.to_string()),
        ("message", full_message),
        ("accelerator", held.map(|h| h.label.clone()).unwrap_or_default()),
        ("session", held.map(|h| h.name.clone()).unwrap_or_default()),
        ("url", held.and_then(|h| h.url.clone()).unwrap_or_default()),
        ("time", now_string()),
    ];
    let url = render(wh.url.trim(), &vars, url_encode);

    let mut req = if wh.method == "GET" {
        app.http.get(&url)
    } else {
        app.http.post(&url)
    };
    let mut has_content_type = false;
    for line in wh.headers.lines() {
        let Some((k, v)) = line.split_once(':') else { continue };
        let (k, v) = (k.trim(), v.trim());
        if k.is_empty() {
            continue;
        }
        if k.eq_ignore_ascii_case("content-type") {
            has_content_type = true;
        }
        req = req.header(k, v);
    }
    if wh.method != "GET" {
        let body = render(&wh.body_template, &vars, json_escape);
        if !has_content_type {
            req = req.header("Content-Type", "application/json");
        }
        req = req.body(body);
    }

    let resp = req.send().await.map_err(|e| e.to_string())?;
    let code = resp.status().as_u16();
    if resp.status().is_success() {
        Ok(code)
    } else {
        let text = resp.text().await.unwrap_or_default();
        Err(format!("HTTP {code}：{}", crate::colab::truncate(&text, 200)))
    }
}
