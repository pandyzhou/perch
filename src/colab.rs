//! Thin wrapper around the official `colab` CLI (google-colab-cli).

use std::{process::Stdio, time::Duration};

use anyhow::Context;
use tokio::{io::AsyncWriteExt, process::Command, sync::watch};

use crate::{config::AuthMode, state::Acct};

pub mod oauth;
mod output;
pub mod usage;

pub use output::{endpoint_of, first_https_url, listed_sessions, strip_ansi, truncate, CliOutput, MissingRecord, Presence};

pub fn colab_bin() -> String {
    std::env::var("COLAB_BIN").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "colab".into())
}

/// The Python that has the CLI's modules (the image's; `COLAB_PYTHON` names another).
fn python_bin() -> String {
    std::env::var("COLAB_PYTHON").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "python3".into())
}

/// An account's environment for the CLI: its own HOME (so the CLI's token and session state stay
/// separate per account), its credentials and no terminal.
fn account_env(cmd: &mut Command, acct: &Acct, auth: AuthMode) {
    let home = acct.home();
    let _ = std::fs::create_dir_all(&home);
    if auth == AuthMode::Adc {
        cmd.env("GOOGLE_APPLICATION_CREDENTIALS", acct.adc_path());
    }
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
}

/// Build a `colab` command for an account: its environment (`account_env`) and auth flags.
pub fn build_command(acct: &Acct, auth: AuthMode, args: &[String]) -> Command {
    let mut cmd = Command::new(colab_bin());
    if auth == AuthMode::Adc {
        cmd.arg("--auth").arg("adc");
    }
    cmd.args(args);
    account_env(&mut cmd, acct, auth);
    cmd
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
    let auth = acct.auth_mode();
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
            Ok(CliOutput::completed(
                args,
                output.status.code(),
                strip_ansi(&String::from_utf8_lossy(&output.stdout)),
                strip_ansi(&String::from_utf8_lossy(&output.stderr)),
            ))
        }
    }
}

/// Puts a session's record back into the CLI's store, with the CLI's own modules (`src/adopt.py`,
/// which tells why and how).
const ADOPT_PY: &str = include_str!("adopt.py");
/// Its exit status when Colab does not list the machine (any more).
const ADOPT_NOT_ASSIGNED: i32 = 3;

/// Make the CLI know a session again: the machine `endpoint` is on Colab's list, under no name of
/// the CLI's. `Ok(false)` when Colab does not list the machine after all; what else went wrong is
/// the error's text.
pub async fn adopt(acct: &Acct, name: &str, endpoint: &str) -> Result<bool, String> {
    let auth = acct.auth_mode();
    let mut cmd = Command::new(python_bin());
    cmd.arg("-c").arg(ADOPT_PY).arg(name).arg(endpoint).arg(if auth == AuthMode::Adc { "adc" } else { "oauth2" });
    account_env(&mut cmd, acct, auth);
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let output = match tokio::time::timeout(Duration::from_secs(90), cmd.output()).await {
        Err(_) => return Err("命令超时".into()),
        Ok(Err(e)) => return Err(format!("无法启动 `{}`：{e}", python_bin())),
        Ok(Ok(o)) => o,
    };
    match output.status.code() {
        Some(0) => return Ok(true),
        Some(ADOPT_NOT_ASSIGNED) => return Ok(false),
        _ => {}
    }
    let said = format!("{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
    let last = said.lines().map(str::trim).rfind(|l| !l.is_empty()).unwrap_or("没有输出");
    Err(truncate(last, 300))
}

/// Convenience: run with no stdin, no extra env, not cancellable.
pub async fn simple(acct: &Acct, args: &[&str], timeout_secs: u64) -> anyhow::Result<CliOutput> {
    let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
    run(acct, &args, None, Duration::from_secs(timeout_secs), &[], None).await
}

/// Ask Colab whether it still has a machine (`colab sessions`; the CLI itself drops its records of
/// the sessions whose machines are not on that list). A CLI that is not logged in, and has no
/// record left, prints an empty list and ends well: that is no answer.
pub async fn presence(acct: &Acct, name: &str, endpoint: Option<&str>) -> Presence {
    match simple(acct, &["sessions"], 90).await {
        Ok(out) if out.ok() && !out.auth_required() => output::presence_in(&out.combined(), name, endpoint),
        _ => Presence::Unknown,
    }
}

pub fn valid_session_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}
