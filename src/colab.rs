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
                .rfind(|l| !l.is_empty())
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

// ---------- in-page OAuth login (was oauth.rs) ----------

pub mod oauth {
    //! In-page OAuth login: drive the CLI's copy-paste authorization flow.
    //!
    //! The CLI (with `--auth oauth2`, the default) prints a Google authorization URL and
    //! reads the pasted code from stdin. We run `colab usage`, which needs credentials,
    //! surface the URL to the browser, and write the code the user pastes to its stdin.
    //! The resulting token is stored by `keyring` (file backend inside the data volume).

    use std::{
        process::Stdio,
        sync::{Arc, LazyLock, Mutex},
        time::Duration,
    };

    use regex::Regex;
    use serde::Serialize;
    use tokio::{
        io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
        process::ChildStdin,
        sync::oneshot,
    };

    use crate::{
        colab,
        config::AuthMode,
        state::{now_ms, Acct},
    };

    static AUTH_URL_RE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"https://accounts\.google\.com/[^\s"'<>]+"#).unwrap());

    const MAX_OUTPUT: usize = 20_000;
    const FLOW_TIMEOUT: Duration = Duration::from_secs(15 * 60);

    #[derive(Default, Clone, Serialize)]
    pub struct FlowShared {
        pub url: Option<String>,
        pub output: String,
        pub done: bool,
        pub success: Option<bool>,
        pub code_submitted: bool,
        pub started_at: i64,
    }

    pub struct OAuthFlow {
        stdin: Option<ChildStdin>,
        shared: Arc<Mutex<FlowShared>>,
        kill: Option<oneshot::Sender<()>>,
    }

    impl OAuthFlow {
        fn snapshot(&self) -> FlowShared {
            self.shared.lock().unwrap().clone()
        }
    }

    async fn read_stream<R: AsyncRead + Unpin>(mut r: R, shared: Arc<Mutex<FlowShared>>) {
        let mut buf = [0u8; 4096];
        loop {
            match r.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let text = colab::strip_ansi(&String::from_utf8_lossy(&buf[..n]));
                    let mut g = shared.lock().unwrap();
                    g.output.push_str(&text);
                    if g.url.is_none() {
                        // only look at complete lines so a URL split across reads is not truncated
                        let complete_len = g.output.rfind('\n').map(|i| i + 1).unwrap_or(0);
                        let found = AUTH_URL_RE
                            .find(&g.output[..complete_len])
                            .map(|m| m.as_str().to_string());
                        if found.is_some() {
                            g.url = found;
                        }
                    }
                    if g.output.len() > MAX_OUTPUT {
                        let mut cut = g.output.len() - MAX_OUTPUT / 2;
                        while !g.output.is_char_boundary(cut) {
                            cut += 1;
                        }
                        g.output.drain(..cut);
                    }
                }
            }
        }
    }

    /// Start (or restart) the flow and wait until the URL appears or the command ends.
    pub async fn start(acct: &Acct) -> Result<FlowShared, String> {
        let shared = {
            let mut guard = acct.rt.oauth.lock().await;
            if let Some(mut old) = guard.take() {
                if let Some(k) = old.kill.take() {
                    let _ = k.send(());
                }
            }

            let mut cmd = colab::build_command(acct, AuthMode::Oauth2, &["usage".to_string()]);
            cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
            let mut child = cmd
                .spawn()
                .map_err(|e| format!("无法启动 `{}`：{e}", colab::colab_bin()))?;

            let shared = Arc::new(Mutex::new(FlowShared { started_at: now_ms(), ..Default::default() }));
            if let Some(out) = child.stdout.take() {
                tokio::spawn(read_stream(out, shared.clone()));
            }
            if let Some(err) = child.stderr.take() {
                tokio::spawn(read_stream(err, shared.clone()));
            }
            let stdin = child.stdin.take();

            let (kill_tx, kill_rx) = oneshot::channel::<()>();
            let sh = shared.clone();
            let acct2 = acct.clone();
            tokio::spawn(async move {
                let status = tokio::select! {
                    s = child.wait() => s.ok(),
                    _ = kill_rx => None,
                    _ = tokio::time::sleep(FLOW_TIMEOUT) => None,
                };
                drop(child); // kill_on_drop
                // let the readers drain the remaining output
                tokio::time::sleep(Duration::from_millis(500)).await;
                let success = status.map(|s| s.success()).unwrap_or(false);
                let code_submitted = {
                    let mut g = sh.lock().unwrap();
                    g.done = true;
                    g.success = Some(success);
                    g.code_submitted
                };
                if success {
                    acct2.log("success", "Colab OAuth 凭证可用");
                } else if code_submitted {
                    acct2.log("warn", "OAuth 登录失败，请查看凭证页的输出");
                }
            });

            *guard = Some(OAuthFlow { stdin, shared: shared.clone(), kill: Some(kill_tx) });
            shared
        };

        // Wait for the URL, or for the command to finish (already logged in / error).
        for _ in 0..150 {
            {
                let g = shared.lock().unwrap();
                if g.url.is_some() || g.done {
                    return Ok(g.clone());
                }
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        let snap = shared.lock().unwrap().clone();
        Ok(snap)
    }

    /// Write the pasted authorization code and wait for the CLI to finish.
    pub async fn submit_code(acct: &Acct, code: &str) -> Result<FlowShared, String> {
        let code = code.trim();
        if code.is_empty() || code.len() > 1024 || code.contains(['\n', '\r']) {
            return Err("授权码格式不正确".into());
        }
        let shared = {
            let mut guard = acct.rt.oauth.lock().await;
            let flow = guard.as_mut().ok_or("没有进行中的登录流程，请先点击「获取授权链接」")?;
            if flow.snapshot().done {
                return Err("登录流程已结束，请重新获取授权链接".into());
            }
            let mut stdin = flow.stdin.take().ok_or("授权码已经提交过了，请重新获取授权链接")?;
            stdin
                .write_all(format!("{code}\n").as_bytes())
                .await
                .map_err(|e| format!("写入授权码失败：{e}"))?;
            let _ = stdin.flush().await;
            drop(stdin);
            flow.shared.lock().unwrap().code_submitted = true;
            flow.shared.clone()
        };

        for _ in 0..450 {
            {
                let g = shared.lock().unwrap();
                if g.done {
                    return Ok(g.clone());
                }
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        let snap = shared.lock().unwrap().clone();
        Ok(snap)
    }

    pub async fn status(acct: &Acct) -> Option<FlowShared> {
        acct.rt.oauth.lock().await.as_ref().map(|f| f.snapshot())
    }

    pub async fn cancel(acct: &Acct) {
        if let Some(mut flow) = acct.rt.oauth.lock().await.take() {
            if let Some(k) = flow.kill.take() {
                let _ = k.send(());
            }
        }
    }
}

// ---------- compute-unit balance (was usage.rs) ----------

pub mod usage {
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
}
