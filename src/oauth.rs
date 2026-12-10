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
