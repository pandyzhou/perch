//! Compute-unit balance per account (`colab usage`), refreshed in the background.

use std::{sync::LazyLock, time::Duration};

use regex::Regex;
use serde::Serialize;
use serde_json::json;

use crate::{
    colab::{self, CliOutput},
    state::{now_ms, Acct, AppState},
};

static BALANCE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)balance:\s*([0-9][0-9,]*(?:\.[0-9]+)?)").unwrap());
static RATE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)usage rate:\s*([0-9][0-9,]*(?:\.[0-9]+)?)").unwrap());
static ACTIVE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)active assignments:\s*([0-9]+)").unwrap());

#[derive(Clone, Serialize, Default)]
pub struct UsageInfo {
    pub ok: bool,
    /// Compute units left.
    pub balance: Option<f64>,
    /// Compute units per hour currently being consumed.
    pub rate: Option<f64>,
    /// Machines currently assigned to the account.
    pub active: Option<u32>,
    pub auth_required: bool,
    pub error: Option<String>,
    pub updated_at: i64,
}

fn number(re: &Regex, text: &str) -> Option<f64> {
    re.captures(text)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().replace(',', "").parse().ok())
}

pub fn from_output(out: &CliOutput) -> UsageInfo {
    let text = out.combined();
    let balance = number(&BALANCE_RE, &text);
    let ok = out.ok() && balance.is_some();
    let auth_required = !ok && out.auth_required();
    let error = if ok {
        None
    } else if auth_required {
        Some("未登录或凭证已失效".to_string())
    } else {
        Some(out.summary())
    };
    UsageInfo {
        ok,
        balance,
        rate: number(&RATE_RE, &text),
        active: number(&ACTIVE_RE, &text).map(|v| v as u32),
        auth_required,
        error,
        updated_at: now_ms(),
    }
}

/// Cache the result and push it to open tabs.
pub fn store(acct: &Acct, info: UsageInfo) {
    *acct.rt.usage.lock().unwrap() = Some(info.clone());
    let payload = json!({ "account": acct.id(), "usage": info });
    let _ = acct.app.events.send(("usage".into(), payload.to_string()));
}

pub async fn refresh(acct: &Acct) -> UsageInfo {
    let info = match colab::simple(acct, &["usage"], 60).await {
        Ok(out) => from_output(&out),
        Err(e) => UsageInfo { error: Some(format!("{e:#}")), updated_at: now_ms(), ..Default::default() },
    };
    store(acct, info.clone());
    info
}

/// Refresh in the background (after logging in, grabbing or releasing a machine).
pub fn refresh_soon(acct: &Acct) {
    let acct = acct.clone();
    tokio::spawn(async move {
        refresh(&acct).await;
    });
}

/// Refresh every account at the configured interval (0 = off). Woken early by
/// `usage_wakeup` when the interval changes.
pub fn spawn_poller(app: AppState) {
    tokio::spawn(async move {
        loop {
            let mins = app.usage_interval_mins();
            if mins > 0 {
                for acct in app.all_accts() {
                    refresh(&acct).await;
                }
            }
            let wait = Duration::from_secs(if mins == 0 { 3600 } else { mins * 60 });
            tokio::select! {
                _ = tokio::time::sleep(wait) => {}
                _ = app.usage_wakeup.notified() => {}
            }
        }
    });
}
