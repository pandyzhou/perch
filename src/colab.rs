//! Thin wrapper around the official `colab` CLI (google-colab-cli).

use std::{process::Stdio, sync::LazyLock, time::Duration};

use anyhow::Context;
use regex::Regex;
use tokio::{io::AsyncWriteExt, process::Command, sync::watch};

use crate::{config::AuthMode, state::Acct};

static ANSI_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07").unwrap());
static HTTPS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"https://[^\s"'<>]+"#).unwrap());

pub fn strip_ansi(s: &str) -> String {
    ANSI_RE.replace_all(s, "").replace('\r', "")
}

pub fn first_https_url(s: &str) -> Option<String> {
    HTTPS_RE.find(s).map(|m| m.as_str().trim_end_matches(['.', ',', ')']).to_string())
}

pub fn colab_bin() -> String {
    std::env::var("COLAB_BIN").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "colab".into())
}

/// Build a `colab` command for an account: its own HOME (so the CLI's token and
/// session state stay separate per account), auth flags and a non-interactive environment.
pub fn build_command(acct: &Acct, auth: AuthMode, args: &[String]) -> Command {
    let home = acct.home();
    let _ = std::fs::create_dir_all(&home);
    let mut cmd = Command::new(colab_bin());
    if auth == AuthMode::Adc {
        cmd.arg("--auth").arg("adc");
        cmd.env("GOOGLE_APPLICATION_CREDENTIALS", acct.adc_path());
    }
    cmd.args(args);
    cmd.env("HOME", &home)
        .env("XDG_DATA_HOME", home.join(".local/share"))
        .env("XDG_CONFIG_HOME", home.join(".config"))
        .env("XDG_CACHE_HOME", home.join(".cache"));
    cmd.env("PYTHONUNBUFFERED", "1")
        .env("NO_COLOR", "1")
        .env("TERM", "dumb")
        // keep rich/textwrap from folding long URLs
        .env("COLUMNS", "10000");
    cmd.kill_on_drop(true);
    cmd
}

#[derive(Debug, Default, Clone)]
pub struct CliOutput {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub cancelled: bool,
}

impl CliOutput {
    pub fn ok(&self) -> bool {
        self.code == Some(0) && !self.timed_out && !self.cancelled
    }

    pub fn combined(&self) -> String {
        let mut s = self.stdout.trim_end().to_string();
        if !self.stderr.trim().is_empty() {
            if !s.is_empty() {
                s.push('\n');
            }
            s.push_str(self.stderr.trim_end());
        }
        s
    }

    /// One-line description of a failure, for logs.
    pub fn summary(&self) -> String {
        if self.timed_out {
            return "命令超时".into();
        }
        if self.cancelled {
            return "已中断".into();
        }
        let pick = |s: &str| {
            s.lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .next_back()
                .map(str::to_string)
        };
        let line = pick(&self.stderr)
            .or_else(|| pick(&self.stdout))
            .unwrap_or_else(|| format!("退出码 {:?}，无输出", self.code));
        truncate(&line, 300)
    }

    /// Heuristics for "not logged in / credentials invalid".
    pub fn auth_required(&self) -> bool {
        let t = self.combined().to_lowercase();
        [
            "accounts.google.com/o/oauth2",
            "authorization code",
            "application-default login",
            "defaultcredentialserror",
            "invalid_grant",
            "eoferror",
            "reauthentication",
        ]
        .iter()
        .any(|p| t.contains(p))
    }
}

pub fn truncate(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let mut out: String = s.chars().take(max_chars).collect();
        out.push('…');
        out
    }
}

/// Resolves once the watch value becomes `true`; never resolves if the sender is gone.
pub async fn wait_cancel(rx: &mut watch::Receiver<bool>) {
    loop {
        let cancelled = *rx.borrow();
        if cancelled {
            return;
        }
        if rx.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

/// Run `colab <args>` and collect its output.
pub async fn run(
    acct: &Acct,
    args: &[String],
    stdin: Option<String>,
    timeout: Duration,
    extra_env: &[(&str, String)],
    cancel: Option<&mut watch::Receiver<bool>>,
) -> anyhow::Result<CliOutput> {
    let auth = acct.config().auth_mode;
    let mut cmd = build_command(acct, auth, args);
    for (k, v) in extra_env {
        cmd.env(k, v);
    }
    cmd.stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .with_context(|| format!("无法启动 `{}`，请确认已安装 google-colab-cli", colab_bin()))?;

    if let Some(input) = stdin {
        if let Some(mut si) = child.stdin.take() {
            let _ = si.write_all(input.as_bytes()).await;
            let _ = si.shutdown().await;
        }
    }

    // Dropping the future drops the child, and kill_on_drop terminates it.
    let wait = tokio::time::timeout(timeout, child.wait_with_output());
    let result = match cancel {
        Some(rx) => tokio::select! {
            r = wait => Some(r),
            _ = wait_cancel(rx) => None,
        },
        None => Some(wait.await),
    };

    match result {
        None => Ok(CliOutput { cancelled: true, ..Default::default() }),
        Some(Err(_elapsed)) => Ok(CliOutput { timed_out: true, ..Default::default() }),
        Some(Ok(output)) => {
            let output = output.context("等待 colab 命令结束失败")?;
            Ok(CliOutput {
                code: output.status.code(),
                stdout: strip_ansi(&String::from_utf8_lossy(&output.stdout)),
                stderr: strip_ansi(&String::from_utf8_lossy(&output.stderr)),
                timed_out: false,
                cancelled: false,
            })
        }
    }
}

/// Convenience: run with no stdin, no extra env, not cancellable.
pub async fn simple(acct: &Acct, args: &[&str], timeout_secs: u64) -> anyhow::Result<CliOutput> {
    let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
    run(acct, &args, None, Duration::from_secs(timeout_secs), &[], None).await
}

/// Whether a session with this name is listed by `colab sessions`.
/// `None` when the listing itself failed.
pub async fn session_listed(acct: &Acct, name: &str) -> Option<bool> {
    match simple(acct, &["sessions"], 90).await {
        Ok(out) if out.ok() => Some(out.combined().contains(name)),
        _ => None,
    }
}

pub fn valid_session_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}
