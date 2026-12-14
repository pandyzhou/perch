//! Run code on one of an account's held machines (`colab exec`), streaming the output
//! to open tabs. Used by the web terminal and by the MCP `run_code` tool. Each machine
//! has its own run: one at a time, the last one kept until the next.

use std::{
    process::Stdio,
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    sync::oneshot,
};

use crate::{
    colab,
    state::{now_ms, Acct},
};

const MAX_OUTPUT: usize = 200_000;
const MAX_CODE: usize = 100_000;
pub const MAX_TIMEOUT_SECS: u64 = 3600;
static NEXT_RUN: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum Lang {
    #[default]
    Python,
    Shell,
}

#[derive(Clone, Serialize, Default, Debug)]
pub struct ExecResult {
    pub ok: bool,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub cancelled: bool,
    pub duration_ms: u64,
}

#[derive(Clone, Serialize)]
pub struct ExecSnapshot {
    pub run_id: u64,
    pub lang: Lang,
    pub code: String,
    /// "web" or "mcp"
    pub source: String,
    pub session: String,
    pub started_at: i64,
    pub timeout_secs: u64,
    pub running: bool,
    pub output: String,
    pub result: Option<ExecResult>,
}

pub struct ExecRun {
    pub snap: ExecSnapshot,
    kill: Option<oneshot::Sender<()>>,
}

/// The current or last run on a machine.
pub fn snapshot(acct: &Acct, session: &str) -> Option<ExecSnapshot> {
    acct.rt.exec.lock().unwrap().get(session).map(|r| r.snap.clone())
}

/// The current or last run on every machine that has one, oldest first.
pub fn snapshots(acct: &Acct) -> Vec<ExecSnapshot> {
    let mut list: Vec<ExecSnapshot> = acct.rt.exec.lock().unwrap().values().map(|r| r.snap.clone()).collect();
    list.sort_by_key(|s| s.run_id);
    list
}

pub fn is_running(acct: &Acct, session: &str) -> bool {
    acct.rt.exec.lock().unwrap().get(session).map(|r| r.snap.running).unwrap_or(false)
}

fn char_floor(s: &str, mut i: usize) -> usize {
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

/// Start running `code` on a held machine (`session`; may be left out when the account
/// holds one). Returns the run id, the machine and a receiver that resolves when the run ends.
pub fn start(
    acct: &Acct,
    session: Option<&str>,
    code: &str,
    lang: Lang,
    timeout_secs: u64,
    source: &str,
) -> Result<(u64, String, oneshot::Receiver<ExecResult>), String> {
    let held = acct.pick_machine(session)?;
    if code.trim().is_empty() {
        return Err("代码为空".into());
    }
    if code.len() > MAX_CODE {
        return Err("代码太长（上限 100 KB）".into());
    }
    let timeout_secs = timeout_secs.clamp(10, MAX_TIMEOUT_SECS);
    let run_id = NEXT_RUN.fetch_add(1, Ordering::Relaxed);
    let (kill_tx, kill_rx) = oneshot::channel();
    let (done_tx, done_rx) = oneshot::channel();
    let snap = ExecSnapshot {
        run_id,
        lang,
        code: code[..char_floor(code, 4000.min(code.len()))].to_string(),
        source: source.to_string(),
        session: held.name.clone(),
        started_at: now_ms(),
        timeout_secs,
        running: true,
        output: String::new(),
        result: None,
    };
    {
        let mut guard = acct.rt.exec.lock().unwrap();
        if guard.get(&held.name).map(|r| r.snap.running).unwrap_or(false) {
            return Err("这台机器上已有代码在执行，请等它结束或先停止".into());
        }
        guard.insert(held.name.clone(), ExecRun { snap: snap.clone(), kill: Some(kill_tx) });
    }
    let payload = json!({ "account": acct.id(), "exec": snap });
    let _ = acct.app.events.send(("exec_start".into(), payload.to_string()));
    acct.log(
        "info",
        format!(
            "{}在 {} 上执行 {} 代码",
            if source == "mcp" { "MCP " } else { "终端" },
            held.name,
            if lang == Lang::Shell { "Shell" } else { "Python" }
        ),
    );

    let body = match lang {
        Lang::Python => code.to_string(),
        // a cell magic must be the first line of the cell
        Lang::Shell => format!("%%bash\n{code}\n"),
    };
    let acct2 = acct.clone();
    let session = held.name.clone();
    tokio::spawn(async move {
        let result = run(&acct2, run_id, &session, body, timeout_secs, kill_rx).await;
        finish(&acct2, run_id, result.clone());
        // the CLI has no record of this session (any more): looked into at once, as after the
        // panel's own commands (`colab::run`)
        if !result.ok && !result.timed_out && !result.cancelled {
            let unknown = acct2
                .rt
                .exec
                .lock()
                .unwrap()
                .get(&session)
                .is_some_and(|r| r.snap.run_id == run_id && colab::says_session_gone(&r.snap.output, &session));
            if unknown {
                crate::grabber::session_gone(&acct2, &session);
            }
        }
        let _ = done_tx.send(result);
    });
    Ok((run_id, held.name, done_rx))
}

/// Stop waiting for the current run on a machine (kills the local `colab exec`; code
/// already sent to the kernel may keep running until the kernel is restarted). Without a
/// machine it is the one run in progress, if there is exactly one.
pub fn cancel(acct: &Acct, session: Option<&str>) -> bool {
    let mut guard = acct.rt.exec.lock().unwrap();
    let mut running: Vec<&mut ExecRun> = guard
        .values_mut()
        .filter(|r| r.snap.running && session.map(|s| s == r.snap.session).unwrap_or(true))
        .collect();
    match running.as_mut_slice() {
        [run] => {
            if let Some(k) = run.kill.take() {
                let _ = k.send(());
            }
            true
        }
        _ => false,
    }
}

/// The machine went away (released, lost or removed from the panel): drop its run, and
/// stop waiting for it if it is still in progress.
pub fn forget_machine(acct: &Acct, session: &str) {
    let run = acct.rt.exec.lock().unwrap().remove(session);
    if let Some(k) = run.and_then(|r| r.kill) {
        let _ = k.send(());
    }
}

async fn run(
    acct: &Acct,
    run_id: u64,
    session: &str,
    body: String,
    timeout_secs: u64,
    kill_rx: oneshot::Receiver<()>,
) -> ExecResult {
    let started = Instant::now();
    // `colab exec` gives up after 30 s without kernel output by default. Long silent steps
    // (pip install, downloads) are normal for terminal commands, and our own timeout
    // already bounds the whole run, so allow silence for that long.
    let args = vec![
        "exec".to_string(),
        "-s".to_string(),
        session.to_string(),
        "--timeout".to_string(),
        timeout_secs.to_string(),
    ];
    let mut cmd = colab::build_command(acct, acct.auth_mode(), &args);
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            append(acct, run_id, "err", &format!("无法启动 `{}`：{e}\n", colab::colab_bin()));
            return ExecResult { duration_ms: started.elapsed().as_millis() as u64, ..Default::default() };
        }
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(body.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }
    let out = child.stdout.take();
    let err = child.stderr.take();
    let (a1, a2) = (acct.clone(), acct.clone());
    let r1 = tokio::spawn(async move {
        if let Some(o) = out {
            pump(o, &a1, run_id, "out").await;
        }
    });
    let r2 = tokio::spawn(async move {
        if let Some(e) = err {
            pump(e, &a2, run_id, "err").await;
        }
    });
    let (status, timed_out, cancelled) = tokio::select! {
        s = child.wait() => (s.ok(), false, false),
        _ = tokio::time::sleep(Duration::from_secs(timeout_secs)) => (None, true, false),
        _ = kill_rx => (None, false, true),
    };
    drop(child); // kill_on_drop
    let _ = tokio::time::timeout(Duration::from_secs(3), async {
        let _ = r1.await;
        let _ = r2.await;
    })
    .await;
    let exit_code = status.and_then(|s| s.code());
    ExecResult {
        ok: exit_code == Some(0) && !timed_out && !cancelled,
        exit_code,
        timed_out,
        cancelled,
        duration_ms: started.elapsed().as_millis() as u64,
    }
}

async fn pump<R: AsyncRead + Unpin>(mut reader: R, acct: &Acct, run_id: u64, stream: &'static str) {
    let mut buf = [0u8; 8192];
    let mut pending: Vec<u8> = Vec::new();
    loop {
        match reader.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                pending.extend_from_slice(&buf[..n]);
                // emit only complete UTF-8; keep a split multi-byte char for the next read
                let valid = match std::str::from_utf8(&pending) {
                    Ok(s) => s.len(),
                    Err(e) if e.error_len().is_none() => e.valid_up_to(),
                    Err(_) => pending.len(),
                };
                if valid == 0 {
                    continue;
                }
                let text = String::from_utf8_lossy(&pending[..valid]).into_owned();
                pending.drain(..valid);
                append(acct, run_id, stream, &colab::strip_ansi(&text));
            }
        }
    }
    if !pending.is_empty() {
        append(acct, run_id, stream, &String::from_utf8_lossy(&pending));
    }
}

fn append(acct: &Acct, run_id: u64, stream: &str, text: &str) {
    if text.is_empty() {
        return;
    }
    {
        let mut guard = acct.rt.exec.lock().unwrap();
        let Some(run) = guard.values_mut().find(|r| r.snap.run_id == run_id) else { return };
        let out = &mut run.snap.output;
        out.push_str(text);
        if out.len() > MAX_OUTPUT {
            let cut = out.len() - MAX_OUTPUT / 2;
            let cut = (cut..out.len()).find(|&i| out.is_char_boundary(i)).unwrap_or(out.len());
            out.drain(..cut);
        }
    }
    let payload = json!({ "account": acct.id(), "run_id": run_id, "stream": stream, "text": text });
    let _ = acct.app.events.send(("exec_output".into(), payload.to_string()));
}

fn finish(acct: &Acct, run_id: u64, result: ExecResult) {
    let source = {
        let mut guard = acct.rt.exec.lock().unwrap();
        let Some(run) = guard.values_mut().find(|r| r.snap.run_id == run_id) else { return };
        run.snap.running = false;
        run.snap.result = Some(result.clone());
        run.kill = None;
        run.snap.source.clone()
    };
    let payload = json!({ "account": acct.id(), "run_id": run_id, "result": result });
    let _ = acct.app.events.send(("exec_done".into(), payload.to_string()));
    let who = if source == "mcp" { "MCP " } else { "终端" };
    let secs = result.duration_ms as f64 / 1000.0;
    let (level, msg) = if result.ok {
        ("info", format!("{who}代码执行完成，用时 {secs:.1} 秒"))
    } else if result.timed_out {
        ("warn", format!("{who}代码执行超时（{secs:.0} 秒），远端可能仍在运行"))
    } else if result.cancelled {
        ("warn", format!("{who}已停止等待，远端代码可能仍在运行"))
    } else {
        ("warn", format!("{who}代码执行失败（退出码 {:?}），用时 {secs:.1} 秒", result.exit_code))
    };
    acct.log(level, msg);
}
