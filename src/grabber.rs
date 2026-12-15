//! Grabbing machines (try candidates round after round) and keeping the held ones alive.
//!
//! An account holds any number of machines. A grab gets one more: one grab runs at a time
//! and ends when it has its machine. Every held machine has its own keep-alive loop, so a
//! grab, a release or a slow keep-alive of one machine never holds up another.

use std::{
    collections::HashSet,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

use chrono::{FixedOffset, TimeZone, Utc};
use rand::Rng;
use tokio::sync::watch;

use crate::{
    colab::{self, Presence},
    config::Candidate,
    state::{now_ms, Acct, HeldSession, SaveOutcome, TaskHandle},
};

const KEEPALIVE_CODE: &str = "print('colab-grabber keepalive')\n";
/// How long one keep-alive command may take. The CLI's own retries are over within about 40
/// seconds, with a result or an error; a command still running after that waits for an
/// answer of the kernel that never comes, and the CLI sets no limit to that wait.
const KEEPALIVE_TIMEOUT: Duration = Duration::from_secs(60);
/// After this many failed rounds in a row the loop asks Colab whether the machine is still there.
const KEEPALIVE_MAX_FAILURES: u32 = 3;
/// Colab takes a machine back 24 hours after it was assigned.
const LIFETIME_MS: i64 = 24 * 3600 * 1000;
/// Around that moment the keep-alive loop asks Colab for its session list this often...
const EXPIRY_CHECK_MS: i64 = 30 * 1000;
/// ...from this long before the 24 hours are over (`since` is noted a little after Colab
/// assigned the machine, later still when a grab was only confirmed after its timeout)...
const EXPIRY_EARLY_MS: i64 = 5 * 60 * 1000;
/// ...to this long after them. A machine still there by then is left to the keep-alive.
const EXPIRY_LATE_MS: i64 = 10 * 60 * 1000;
/// How long a newly assigned machine gets to answer before it is held without having answered.
const ARRIVAL_WAIT: Duration = Duration::from_secs(90);
/// How long one question to a new machine may take...
const ARRIVAL_ASK: Duration = Duration::from_secs(20);
/// ...and the pause before the next one.
const ARRIVAL_PAUSE: Duration = Duration::from_secs(5);
/// A new machine that does not answer is looked for on Colab's list from this long after it was
/// assigned: a list asked at once might not have an assignment of a second ago yet.
const ARRIVAL_LIST_AFTER: Duration = Duration::from_secs(15);

fn unfinished(task: &Option<TaskHandle>) -> bool {
    task.as_ref().map(|t| !t.join.is_finished()).unwrap_or(false)
}

pub async fn is_grabbing(acct: &Acct) -> bool {
    let task = acct.rt.task.lock().await;
    unfinished(&task)
}

/// Whether some enabled candidate row is this account's.
fn has_candidates(acct: &Acct) -> bool {
    acct.config().candidates.iter().any(|c| c.applies_to(acct.id()))
}

/// Start grabbing a machine; the machines already held stay as they are. An account that
/// holds one gets one more only when `another` says so: a machine costs compute units, so
/// a second one must never come from a stale page or a careless call.
pub async fn start(acct: &Acct, another: bool) -> Result<(), String> {
    let mut task = acct.rt.task.lock().await;
    if unfinished(&task) {
        return Err("已经在抢机了".into());
    }
    let held = acct.status().machines.len();
    if held > 0 && !another {
        return Err(format!(
            "这个账号已经持有 {held} 台机器，没有再抢。要再抢一台，请点「再抢一台」（MCP 传 another=true）"
        ));
    }
    if !has_candidates(acct) {
        return Err("这个账号没有分到候选机型：在「抢机」页给它分一行".into());
    }
    spawn_grab(acct, &mut task, 1, false);
    Ok(())
}

/// Run a grab for `want` machines in the background.
fn spawn_grab(acct: &Acct, slot: &mut Option<TaskHandle>, want: u32, resuming: bool) {
    // said before the task runs, so that the answer to the request shows it already
    acct.update_status(|s| {
        s.grabbing = want;
        s.started_at = Some(now_ms());
        s.round = 0;
        s.attempts = 0;
        s.last_error = None;
    });
    let (tx, rx) = watch::channel(false);
    let a = acct.clone();
    let join = tokio::spawn(async move {
        let mut cancel = rx;
        // Do this in the cancellable grab task, not on the server's startup path.
        if resuming && !can_resume(&a, &mut cancel).await {
            return;
        }
        while grab(&a, &mut cancel).await {
            if a.status().grabbing == 0 {
                break;
            }
        }
        a.update_status(|s| {
            s.grabbing = 0;
            s.next_attempt_at = None;
            s.current_try = None;
        });
    });
    *slot = Some(TaskHandle { cancel: tx, join });
}

/// Stop the grab in progress. Held machines are not touched.
pub async fn stop(acct: &Acct) -> bool {
    let handle = acct.rt.task.lock().await.take();
    let Some(t) = handle else { return false };
    if t.join.is_finished() {
        return false;
    }
    let _ = t.cancel.send(true);
    let mut join = t.join;
    if tokio::time::timeout(Duration::from_secs(120), &mut join).await.is_err() {
        join.abort();
        acct.update_status(|s| {
            s.grabbing = 0;
            s.next_attempt_at = None;
            s.current_try = None;
        });
        acct.log("warn", "抢机未能在 120 秒内结束，已强制中止");
    }
    true
}

/// A lost machine is to be replaced: one more for the grab in progress, or a new grab.
async fn grab_one_more(acct: &Acct) {
    let mut task = acct.rt.task.lock().await;
    if unfinished(&task) {
        let mut added = false;
        acct.update_status(|s| {
            if s.grabbing > 0 {
                s.grabbing += 1;
                added = true;
            }
        });
        if added {
            return;
        }
        // that grab has its machine and is ending: let it end, then start anew
        if let Some(t) = task.as_mut() {
            let _ = (&mut t.join).await;
        }
    }
    if !has_candidates(acct) {
        acct.log("warn", "没有启用的候选机型，无法重新抢机");
        return;
    }
    spawn_grab(acct, &mut task, 1, false);
}

/// A crash can leave the last saved grab pending even though Colab has already
/// allocated its machine. Never repeat it on an ambiguous list.
fn resume_blocker(output: &str, held: &[HeldSession]) -> Option<&'static str> {
    let listed = colab::listed_sessions(output);
    if listed.is_empty() {
        return (!output.contains("No active sessions found on server")).then_some("无法识别 Colab 的机器列表");
    }
    for (name, endpoint) in listed {
        let recorded = held.iter().any(|m| match m.url.as_deref().and_then(colab::endpoint_of) {
            Some(e) => e == endpoint.as_str(),
            None => m.name == name,
        });
        if !recorded {
            return Some("Colab 上有未记录的机器");
        }
    }
    None
}

async fn can_resume(acct: &Acct, cancel: &mut watch::Receiver<bool>) -> bool {
    let result = colab::run(acct, &["sessions".into()], None, Duration::from_secs(90), &[], Some(&mut *cancel)).await;
    if is_cancelled(cancel) {
        acct.update_status(|s| s.grabbing = 0);
        return false;
    }
    let blocker = match result {
        Ok(out) if out.ok() && !out.auth_required() => resume_blocker(&out.combined(), &acct.status().machines),
        _ => Some("无法向 Colab 核对机器列表"),
    };
    let Some(reason) = blocker else { return true };
    let msg = format!("{reason}，为避免重复申请，未自动恢复抢机。请核对 colab sessions 后手动开始");
    acct.log("warn", &msg);
    acct.update_status(|s| {
        s.grabbing = 0;
        s.last_error = Some(msg);
    });
    false
}
/// After a restart: go on with what the restored status says was running.
pub async fn resume(acct: &Acct) {
    let status = acct.status();
    for m in status.machines.iter().filter(|m| m.keepalive_active) {
        if let Err(e) = keepalive_start(acct, &m.name) {
            acct.log("warn", format!("恢复 {} 的保活失败：{e}", m.name));
        }
    }
    if status.grabbing > 0 {
        let mut task = acct.rt.task.lock().await;
        if has_candidates(acct) {
            spawn_grab(acct, &mut task, status.grabbing, true);
        } else {
            acct.update_status(|s| s.grabbing = 0);
            acct.log("warn", "没有启用的候选机型，抢机没有继续");
        }
    }
}

fn is_cancelled(rx: &watch::Receiver<bool>) -> bool {
    *rx.borrow()
}

/// Returns true if cancelled during the sleep.
async fn sleep_or_cancel(rx: &mut watch::Receiver<bool>, d: Duration) -> bool {
    if is_cancelled(rx) {
        return true;
    }
    tokio::select! {
        _ = tokio::time::sleep(d) => false,
        _ = colab::wait_cancel(rx) => true,
    }
}

fn jitter(max: u64) -> u64 {
    if max == 0 {
        0
    } else {
        rand::thread_rng().gen_range(0..=max)
    }
}

enum HoldEnd {
    Cancelled,
    Lost,
    Released,
}

/// Session names given to a `colab new` that may exist on Colab without being held here: the ones
/// of the attempts that run now, and of an attempt that ended without telling whether it got its
/// machine. Machines are found by their session name whatever their account, so a name is given once.
static ISSUED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// The session name of one attempt: free again when the attempt is over, unless `keep` says the
/// session may be there.
struct IssuedName {
    name: String,
    keep: bool,
}

impl Drop for IssuedName {
    fn drop(&mut self) {
        if !self.keep {
            if let Ok(mut issued) = ISSUED.lock() {
                issued.remove(&self.name);
            }
        }
    }
}

/// A new machine's session name: its model and when it is grabbed, in the panel's time zone
/// (`l4-1213-1911`: an L4, 13 December, 19:11), with `-2`, `-3`… while `taken` says no.
fn session_name(cand: &Candidate, at_ms: i64, zone: FixedOffset, taken: impl Fn(&str) -> bool) -> String {
    let plain = |s: &str| -> String {
        s.chars().filter(char::is_ascii_alphanumeric).take(24).collect::<String>().to_ascii_lowercase()
    };
    let mut head = plain(&cand.model);
    if head.is_empty() {
        head = plain(&cand.kind);
    }
    if head.is_empty() {
        head = "colab".into();
    }
    let at = Utc.timestamp_millis_opt(at_ms).single().unwrap_or_else(Utc::now).with_timezone(&zone);
    let base = format!("{head}-{}", at.format("%m%d-%H%M"));
    if !taken(base.as_str()) {
        return base;
    }
    let mut n = 2u32;
    loop {
        let name = format!("{base}-{n}");
        if !taken(name.as_str()) {
            return name;
        }
        n += 1;
    }
}

/// The name for an attempt of this candidate now: not one of a machine held by any account, and
/// not one in `ISSUED`.
fn issue_name(acct: &Acct, cand: &Candidate) -> IssuedName {
    let held: HashSet<String> =
        acct.app.all_accts().iter().flat_map(|a| a.status().machines.into_iter().map(|m| m.name)).collect();
    let mut issued = ISSUED.lock().unwrap();
    let name = session_name(cand, now_ms(), crate::openai::tz_offset(), |n| held.contains(n) || issued.contains(n));
    issued.insert(name.clone());
    IssuedName { name, keep: false }
}

/// Try candidates until one succeeds. Returns true when a machine was obtained.
async fn grab(acct: &Acct, cancel: &mut watch::Receiver<bool>) -> bool {
    acct.log("info", if acct.status().machines.is_empty() { "开始抢机" } else { "开始再抢一台机器" });
    let mut round: u64 = 0;
    loop {
        // Re-read each round so config edits apply without restarting.
        let cfg = acct.config();
        // this account's rows, in their order
        let candidates: Vec<Candidate> = cfg.candidates.iter().filter(|c| c.applies_to(acct.id())).cloned().collect();
        if candidates.is_empty() {
            acct.log("error", "这个账号没有分到候选机型，任务停止");
            return false;
        }
        round += 1;
        acct.update_status(|s| {
            s.round = round;
            s.next_attempt_at = None;
        });

        for cand in &candidates {
            if is_cancelled(cancel) {
                acct.log("info", "抢机已停止");
                return false;
            }
            let label = cand.label();
            let mut issued = issue_name(acct, cand);
            let name = issued.name.clone();
            acct.update_status(|s| {
                s.attempts += 1;
                s.current_try = Some(label.clone());
            });
            acct.log("info", format!("第 {round} 轮：尝试 {label}（会话名 {name}）"));

            let mut args = vec!["new".to_string(), "-s".to_string(), name.clone()];
            args.extend(cand.args());
            let env = [("COLAB_CLI_ASSIGN_RETRIES", cfg.cli_assign_retries.to_string())];
            let result = colab::run(
                acct,
                &args,
                None,
                Duration::from_secs(cfg.attempt_timeout_secs),
                &env,
                Some(&mut *cancel),
            )
            .await;

            match result {
                Err(e) => {
                    let msg = format!("{e:#}");
                    acct.log("error", &msg);
                    acct.update_status(|s| s.last_error = Some(msg));
                }
                Ok(out) if out.ok() => {
                    if settle(acct, &name, &label, cancel).await {
                        return true;
                    }
                    // taken back before it answered: on with the next candidate
                }
                Ok(out) if out.cancelled || out.timed_out => {
                    acct.log(
                        "warn",
                        if out.cancelled {
                            "已中断进行中的申请，正在确认是否已分配到机器…"
                        } else {
                            "申请超时，正在确认是否已分配到机器…"
                        },
                    );
                    let mut taken_back = false;
                    match colab::presence(acct, &name, None).await {
                        Presence::Held => {
                            if settle(acct, &name, &label, cancel).await {
                                return true;
                            }
                            taken_back = true;
                        }
                        Presence::Gone | Presence::Orphan => {}
                        Presence::Unknown => {
                            // the session may be there: its name is not given again
                            issued.keep = true;
                            acct.log(
                                "warn",
                                "无法确认会话状态，请用 colab sessions（或 MCP 的 list_sessions）确认是否有遗留会话，避免持续扣费",
                            );
                        }
                    }
                    if out.cancelled {
                        acct.log("info", "抢机已停止");
                        return false;
                    }
                    if !taken_back {
                        acct.update_status(|s| s.last_error = Some(format!("{label}：申请超时")));
                    }
                }
                Ok(out) => {
                    if out.auth_required() {
                        let msg = "Colab 认证失效或未登录，请到「凭证管理」重新登录。任务已停止";
                        acct.log("error", msg);
                        acct.log("error", colab::truncate(&out.combined(), 800));
                        acct.update_status(|s| s.last_error = Some(msg.into()));
                        return false;
                    }
                    let summary = out.summary();
                    acct.log("warn", format!("{label} 失败：{summary}"));
                    acct.update_status(|s| s.last_error = Some(format!("{label}：{summary}")));
                }
            }
        }

        if cfg.max_rounds > 0 && round >= cfg.max_rounds {
            acct.log("warn", format!("已达到最大轮数 {}，任务停止", cfg.max_rounds));
            return false;
        }
        let wait = cfg.interval_secs + jitter(cfg.jitter_secs);
        acct.update_status(|s| {
            s.current_try = None;
            s.next_attempt_at = Some(now_ms() + (wait as i64) * 1000);
        });
        acct.log("info", format!("本轮全部失败，{wait} 秒后开始下一轮"));
        if sleep_or_cancel(cancel, Duration::from_secs(wait)).await {
            acct.log("info", "抢机已停止");
            return false;
        }
    }
}

/// How the wait for a newly assigned machine ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Arrival {
    /// It answers: commands can be sent to it.
    Ready,
    /// Colab's list no longer has it: taken back before it could be used.
    Gone,
    /// It is assigned and has not answered (in time, or the grab was stopped meanwhile).
    Silent,
}

/// Wait until a newly assigned machine answers. `colab new` is done as soon as Colab has assigned
/// the machine, which then may not be reachable yet, and which Colab now and then takes back within
/// seconds. A `colab exec` that such a machine answers with 404 makes the CLI drop the session,
/// so the first thing asked of it is a folder (`colab ls`): the same way to the machine, and a
/// failure of it leaves the CLI's records alone. While the machine does not answer, Colab's list
/// tells whether it is still assigned; it has to be missing there twice in a row to count as gone.
async fn arrival(acct: &Acct, name: &str, label: &str, endpoint: Option<&str>, cancel: &mut watch::Receiver<bool>) -> Arrival {
    // the folder commands start in (/content), or else the top one, which every machine has
    let content: Vec<String> = ["ls", "-s", name].iter().map(|s| s.to_string()).collect();
    let top: Vec<String> = ["ls", "-s", name, "/"].iter().map(|s| s.to_string()).collect();
    let started = Instant::now();
    let (mut said, mut missing) = (false, false);
    loop {
        for args in [&content, &top] {
            match colab::run(acct, args, None, ARRIVAL_ASK, &[], Some(&mut *cancel)).await {
                Ok(out) if out.ok() => return Arrival::Ready,
                Ok(out) if out.cancelled => return Arrival::Silent,
                _ => {}
            }
        }
        if started.elapsed() >= ARRIVAL_LIST_AFTER {
            let listed = tokio::select! {
                p = colab::presence(acct, name, endpoint) => p,
                _ = colab::wait_cancel(&mut *cancel) => return Arrival::Silent,
            };
            match listed {
                Presence::Gone if missing => return Arrival::Gone,
                Presence::Gone => missing = true,
                // the CLI dropped its record of a machine that is assigned: put back, as for a held one
                Presence::Orphan => match colab::adopt(acct, name, endpoint.unwrap_or_default()).await {
                    Ok(true) => missing = false,
                    Ok(false) if missing => return Arrival::Gone,
                    Ok(false) => missing = true,
                    Err(e) => {
                        acct.log("warn", format!("会话 {name} 的机器在 Colab 上，但命令行工具丢了它的记录，重新接管失败：{e}"));
                        return Arrival::Silent;
                    }
                },
                Presence::Held | Presence::Unknown => missing = false,
            }
        }
        if started.elapsed() >= ARRIVAL_WAIT {
            return Arrival::Silent;
        }
        if !said {
            said = true;
            acct.log("info", format!("已分配到 {label}（会话 {name}），机器还没连上，等它启动…"));
        }
        if sleep_or_cancel(cancel, ARRIVAL_PAUSE).await {
            return Arrival::Silent;
        }
    }
}

/// Colab assigned a machine to the session `name`: wait for it to answer, then hold it. False when
/// Colab took it back before that, so that the attempt failed after all.
async fn settle(acct: &Acct, name: &str, label: &str, cancel: &mut watch::Receiver<bool>) -> bool {
    let since = now_ms();
    // the link holds the machine's endpoint, by which Colab's list knows it
    let url = match colab::simple(acct, &["url", "-s", name], 60).await {
        Ok(out) if out.ok() => colab::first_https_url(&out.stdout),
        _ => None,
    };
    let endpoint = url.as_deref().and_then(colab::endpoint_of).map(str::to_string);
    let how = arrival(acct, name, label, endpoint.as_deref(), cancel).await;
    if how == Arrival::Gone {
        acct.log("warn", format!("⚠️ {label}（会话 {name}）刚分配到就被 Colab 收回了，这次不算抢到"));
        acct.update_status(|s| s.last_error = Some(format!("{label}：刚分配到就被 Colab 收回了")));
        return false;
    }
    on_success(acct, name, label, url, since, how == Arrival::Ready);
    true
}

/// A machine is held from now on, assigned at `since`. `answers` says whether it answered already
/// (`arrival`). One that did not gets its first command all the same: should the machine answer
/// that with 404, the CLI drops the session, which `session_gone` then looks into.
fn on_success(acct: &Acct, name: &str, label: &str, url: Option<String>, since: i64, answers: bool) {
    let held = HeldSession {
        name: name.to_string(),
        label: label.to_string(),
        url,
        since,
        last_keepalive: None,
        keepalive_failures: 0,
        keepalive_active: false,
        next_keepalive_at: None,
    };
    // Checkpoint the machine and the fulfilled request together: a restart
    // between those updates must not ask Colab for the same machine again.
    let saved = acct.update_runtime_status(Some(name), "分配机器", |s| {
        s.grabbing = s.grabbing.saturating_sub(1);
        s.current_try = None;
        s.next_attempt_at = None;
        s.last_error = None;
        s.machines.retain(|m| m.name != held.name);
        s.machines.push(held.clone());
    });
    let msg = format!("✅ 抢到 Colab 机器：{label}（会话 {name}）");
    acct.log("success", saved.message(msg));
    if let Some(u) = &held.url {
        acct.log("info", format!("会话链接：{u}"));
    }
    crate::colab::usage::refresh_soon(acct);
    if !answers {
        acct.log("warn", format!("{name} 已分配，但还没有连上：先保留着，它是否还在由之后的命令和保活来确认"));
    }
    if acct.app.probe_config().auto_install {
        crate::probe::install_soon(acct, name);
    }
    if !acct.config().keepalive_enabled {
        acct.log("info", "未开启自动保活。机器保留，用完请在面板里释放");
    } else if let Err(e) = keepalive_start(acct, name) {
        acct.log("warn", format!("{name} 的保活没有启动：{e}"));
    }
}

/// Start the keep-alive loop of a held machine.
pub fn keepalive_start(acct: &Acct, name: &str) -> Result<(), String> {
    if acct.status().machine(name).is_none() {
        return Err(format!("这个账号没有持有机器 {name}"));
    }
    let mut loops = acct.rt.keepalives.lock().unwrap();
    loops.retain(|_, t| !t.join.is_finished());
    if loops.contains_key(name) {
        return Err("这台机器已经在保活".into());
    }
    let (tx, mut rx) = watch::channel(false);
    let (a, session) = (acct.clone(), name.to_string());
    let join = tokio::spawn(async move {
        let end = keep_alive(&a, &session, &mut rx).await;
        a.update_runtime_status(Some(&session), "结束保活", |s| {
            if let Some(m) = s.machine_mut(&session) {
                m.keepalive_active = false;
                m.next_keepalive_at = None;
            }
        });
        if matches!(end, HoldEnd::Lost) && a.config().regrab_on_lost {
            a.log("info", "会话已丢失，按配置重新抢一台");
            grab_one_more(&a).await;
        }
    });
    loops.insert(name.to_string(), TaskHandle { cancel: tx, join });
    Ok(())
}

/// Stop the keep-alive loop of a machine (the machine stays). Returns whether one was running.
pub async fn keepalive_stop(acct: &Acct, name: &str) -> bool {
    let handle = acct.rt.keepalives.lock().unwrap().remove(name);
    let Some(t) = handle else { return false };
    if t.join.is_finished() {
        return false;
    }
    let _ = t.cancel.send(true);
    let mut join = t.join;
    if tokio::time::timeout(Duration::from_secs(30), &mut join).await.is_err() {
        join.abort();
        acct.update_runtime_status(Some(name), "中止保活", |s| {
            if let Some(m) = s.machine_mut(name) {
                m.keepalive_active = false;
                m.next_keepalive_at = None;
            }
        });
        acct.log("warn", format!("{name} 的保活未能在 30 秒内结束，已强制中止"));
    }
    true
}

/// Stop the grab and every keep-alive loop of the account; the machines stay.
pub async fn stop_all(acct: &Acct) -> bool {
    let mut stopped = stop(acct).await;
    for m in acct.status().machines {
        stopped |= keepalive_stop(acct, &m.name).await;
    }
    stopped
}

/// Keep one machine alive until told to stop, or until the machine is gone.
async fn keep_alive(acct: &Acct, name: &str, cancel: &mut watch::Receiver<bool>) -> HoldEnd {
    acct.update_runtime_status(Some(name), "启动保活", |s| {
        if let Some(m) = s.machine_mut(name) {
            m.keepalive_active = true;
        }
    });
    acct.log("info", format!("开始为会话 {name} 保活"));
    let mut failures: u32 = 0;
    let since = acct.status().machine(name).map(|m| m.since).unwrap_or_else(now_ms);
    // which end of the 24-hour watch the log has told about
    let (mut watch_said, mut over_said) = (false, false);

    loop {
        let cfg = acct.config();
        let next = now_ms() + (cfg.keepalive_interval_secs as i64) * 1000;
        acct.update_runtime_status(Some(name), "更新保活时间", |s| {
            if let Some(m) = s.machine_mut(name) {
                m.next_keepalive_at = Some(next);
            }
        });
        // Wait for the keep-alive. When the machine's 24 hours end, Colab takes it back: around
        // that moment the wait also asks for the session list, and a machine that is no longer
        // on it leaves the panel at once, without the failed keep-alives it would take otherwise.
        loop {
            let now = now_ms();
            let check = expiry_check_at(since, now).filter(|t| *t < next);
            let wake = check.unwrap_or(next);
            if sleep_or_cancel(cancel, Duration::from_millis((wake - now).max(0) as u64)).await {
                acct.log("info", format!("{name} 的保活已停止（机器仍保留）"));
                return HoldEnd::Cancelled;
            }
            if acct.status().machine(name).is_none() {
                acct.log("info", format!("会话 {name} 已被释放，保活结束"));
                return HoldEnd::Released;
            }
            if check.is_none() {
                break;
            }
            if !watch_said {
                watch_said = true;
                acct.log("info", format!("会话 {name} 已持有近 24 小时，到期会被 Colab 收回：开始每 30 秒确认一次"));
            }
            let there = tokio::select! {
                c = check_machine(acct, name) => c,
                _ = colab::wait_cancel(&mut *cancel) => {
                    acct.log("info", format!("{name} 的保活已停止（机器仍保留）"));
                    return HoldEnd::Cancelled;
                }
            };
            if there == Check::Gone {
                return lost_here(acct, name, true);
            }
        }
        if watch_said && !over_said && expiry_check_at(since, now_ms()).is_none() {
            over_said = true;
            acct.log("info", format!("会话 {name} 满 24 小时后仍在，不再每 30 秒确认，照常保活"));
        }

        if crate::exec::is_running(acct, name) {
            // the kernel is busy with a user command, which keeps the machine active anyway
            acct.log("info", format!("{name} 上正在执行代码，本轮保活跳过"));
            continue;
        }

        match keepalive_round(acct, name, cancel).await {
            Round::Cancelled => {
                acct.log("info", format!("{name} 的保活已停止（机器仍保留）"));
                return HoldEnd::Cancelled;
            }
            Round::Busy(err) => {
                acct.log("info", format!("保活命令未成功（{name}：{err}），机器上正在执行代码，本轮不再重试"));
            }
            Round::Alive(first) => {
                failures = 0;
                acct.update_runtime_status(Some(name), "记录保活成功", |s| {
                    if let Some(m) = s.machine_mut(name) {
                        m.last_keepalive = Some(now_ms());
                        m.keepalive_failures = 0;
                    }
                });
                match first {
                    None => acct.log("info", format!("保活成功：{name}")),
                    Some(err) => acct.log("info", format!("保活成功：{name}（首次失败：{err}，重试成功）")),
                }
            }
            Round::Failed { first, second, unknown } => {
                failures += 1;
                acct.update_runtime_status(Some(name), "记录保活失败", |s| {
                    if let Some(m) = s.machine_mut(name) {
                        m.keepalive_failures = failures;
                    }
                });
                acct.log("warn", format!("保活失败（{name}，连续 {failures} 次）：{first}；重试：{second}"));
                // a round now and then fails on a machine that is fine, so it takes several
                // failed rounds in a row to look; near and past the end of the machine's
                // 24 hours one is enough. When the CLI said it does not know the session, the
                // look is under way already (`session_gone`), and ends this loop if the machine is gone.
                let expired = lifetime_over(since, now_ms());
                if !unknown && (failures >= KEEPALIVE_MAX_FAILURES || expired) {
                    match check_machine(acct, name).await {
                        Check::Gone => return lost_here(acct, name, expired),
                        Check::There => {
                            acct.log("warn", format!("会话 {name} 仍在列表中，继续保活"));
                            failures = 0;
                        }
                        Check::NoList => acct.log("warn", "无法获取会话列表，下次继续尝试"),
                        Check::Pending => {}
                    }
                }
            }
        }
    }
}

/// How a round of keep-alive ended.
enum Round {
    /// The command ran on the machine; with what went wrong the first time when it took the
    /// second command.
    Alive(Option<String>),
    /// Both commands failed: what went wrong the first and the second time, and whether the CLI
    /// said that it has no record of the session.
    Failed { first: String, second: String, unknown: bool },
    /// The first command failed (this is what went wrong), and by then code of the user was
    /// running on the machine.
    Busy(String),
    Cancelled,
}

/// One round of keep-alive: the command, and once more right away when it failed. Now and
/// then a command gets no answer from a machine that is fine (Colab's proxy to the machine
/// stalls for a moment) and the next one gets through, so a round fails only when both do.
async fn keepalive_round(acct: &Acct, name: &str, cancel: &mut watch::Receiver<bool>) -> Round {
    let args = vec!["exec".to_string(), "-s".to_string(), name.to_string()];
    let mut first = None;
    let mut unknown = false;
    loop {
        let result = colab::run(
            acct,
            &args,
            Some(KEEPALIVE_CODE.to_string()),
            KEEPALIVE_TIMEOUT,
            &[],
            Some(&mut *cancel),
        )
        .await;
        let err = match result {
            Ok(out) if out.ok() => return Round::Alive(first),
            Ok(out) if out.cancelled => return Round::Cancelled,
            Ok(out) => {
                unknown |= colab::says_session_gone(&out.combined(), name);
                out.summary()
            }
            Err(e) => format!("{e:#}"),
        };
        if let Some(first) = first {
            return Round::Failed { first, second: err, unknown };
        }
        if crate::exec::is_running(acct, name) {
            // the second command would wait behind that code, which keeps the machine active anyway
            return Round::Busy(err);
        }
        first = Some(err);
    }
}

/// Whether a machine held since `since` is near or past the end of its 24 hours.
fn lifetime_over(since: i64, now: i64) -> bool {
    now >= since + LIFETIME_MS - EXPIRY_EARLY_MS
}

/// When to ask Colab next whether a machine held since `since` is still there: at the start
/// of the time around the end of its 24 hours, then at short intervals; `None` after it.
fn expiry_check_at(since: i64, now: i64) -> Option<i64> {
    let start = since + LIFETIME_MS - EXPIRY_EARLY_MS;
    let end = since + LIFETIME_MS + EXPIRY_LATE_MS;
    if now < start {
        Some(start)
    } else if now < end {
        Some(now + EXPIRY_CHECK_MS)
    } else {
        None
    }
}

/// A held machine is gone on Colab's side: it leaves the panel. `expired` says that its 24 hours
/// were over. False when the machine had left the panel already: then somebody else saw to it.
fn lost(acct: &Acct, name: &str, expired: bool) -> bool {
    if !take_machine(acct, name, "移除已丢失的机器").0 {
        return false;
    }
    let msg = if expired {
        format!("⚠️ Colab 会话 {name} 已满 24 小时，被 Colab 回收")
    } else {
        format!("⚠️ Colab 会话 {name} 已丢失（可能已被回收）")
    };
    acct.log("error", &msg);
    forget(acct, name);
    true
}

/// `lost` for the keep-alive loop of that machine: how the loop ends.
fn lost_here(acct: &Acct, name: &str, expired: bool) -> HoldEnd {
    if lost(acct, name, expired) {
        HoldEnd::Lost
    } else {
        HoldEnd::Released
    }
}

/// Machines that are being looked for on Colab's list right now: one look at a time per machine.
static LOOKING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// One look for a machine; over when this is dropped.
struct Looking(String);

impl Looking {
    /// `None` while another look for this machine is under way.
    fn claim(name: &str) -> Option<Looking> {
        LOOKING.lock().ok()?.insert(name.to_string()).then(|| Looking(name.to_string()))
    }
}

impl Drop for Looking {
    fn drop(&mut self) {
        if let Ok(mut looking) = LOOKING.lock() {
            looking.remove(&self.0);
        }
    }
}

/// What a look for a held machine on Colab's list found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Check {
    /// It is there, and the CLI knows it (again).
    There,
    /// Colab does not list it any more.
    Gone,
    /// The list could not be had.
    NoList,
    /// Nothing to add: another look for this machine is under way, or the machine is there and
    /// its record could not be put back, which the log says already.
    Pending,
}

/// Look for a held machine on Colab's list, unless a look for it is under way.
async fn check_machine(acct: &Acct, name: &str) -> Check {
    match Looking::claim(name) {
        Some(_looking) => look(acct, name).await,
        None => Check::Pending,
    }
}

/// Look for a held machine on Colab's list (the caller has the `Looking` of it). A machine that is
/// there while the CLI dropped its record of it, which the CLI does when the machine answers one
/// command with 404 or 401, gets its record back: without it no command reaches the machine, which
/// goes on costing compute units.
async fn look(acct: &Acct, name: &str) -> Check {
    let endpoint = acct.status().machine(name).and_then(|m| m.url.as_deref()).and_then(colab::endpoint_of).map(str::to_string);
    match colab::presence(acct, name, endpoint.as_deref()).await {
        Presence::Held => Check::There,
        Presence::Gone => Check::Gone,
        Presence::Unknown => Check::NoList,
        Presence::Orphan => match colab::adopt(acct, name, endpoint.as_deref().unwrap_or_default()).await {
            Ok(true) => {
                acct.log("info", format!("命令行工具丢了会话 {name} 的记录，而机器还在 Colab 上：已重新接管，可以继续用"));
                Check::There
            }
            // gone between the list and now
            Ok(false) => Check::Gone,
            Err(e) => {
                acct.log(
                    "error",
                    format!("会话 {name} 的机器还在 Colab 上（仍在消耗计算单元），但命令行工具丢了它的记录，重新接管失败：{e}。不用它的话请点「释放」"),
                );
                Check::Pending
            }
        },
    }
}

/// The CLI said that it has no record of a session (`colab::says_session_gone`). For a held
/// machine this is looked into at once, in the background: a machine that Colab no longer lists
/// leaves the panel now, and not after rounds of failed keep-alives during which a deployment to
/// it could only fail; one that is still there gets its record back (`look`).
pub fn session_gone(acct: &Acct, name: &str) {
    if acct.status().machine(name).is_none() {
        return;
    }
    // a look under way, or the machine is being released
    let Some(looking) = Looking::claim(name) else { return };
    let (acct, name) = (acct.clone(), name.to_string());
    tokio::spawn(async move {
        let Some(before) = acct.status().machine(&name).cloned() else { return };
        let found = look(&acct, &name).await;
        drop(looking);
        match found {
            Check::There | Check::Pending => {}
            Check::NoList => acct.log("warn", format!("命令行工具说找不到会话 {name}，暂时没能向 Colab 确认它是否还在")),
            Check::Gone => {
                if !lost(&acct, &name, lifetime_over(before.since, now_ms())) {
                    return;
                }
                // its keep-alive loop ends without a word of its own; a machine that was kept
                // alive is replaced as the loop would have replaced it
                keepalive_drop(&acct, &name);
                if before.keepalive_active && acct.config().regrab_on_lost {
                    acct.log("info", "会话已丢失，按配置重新抢一台");
                    grab_one_more(&acct).await;
                }
            }
        }
    });
}

/// End the keep-alive loop of a machine that is gone.
fn keepalive_drop(acct: &Acct, name: &str) {
    if let Some(t) = acct.rt.keepalives.lock().unwrap().remove(name) {
        t.join.abort();
    }
}

/// Take a machine out of the account's list.
fn take_machine(acct: &Acct, name: &str, action: &str) -> (bool, SaveOutcome) {
    let mut taken = false;
    let saved = acct.update_runtime_status(Some(name), action, |s| {
        if let Some(i) = s.machines.iter().position(|m| m.name == name) {
            s.machines.remove(i);
            taken = true;
        }
    });
    (taken, saved)
}

/// What hangs on a machine that is no longer held: its probe, its agent and the plugins
/// deployed there, code run on it.
fn forget(acct: &Acct, name: &str) {
    crate::colab::usage::refresh_soon(acct);
    crate::probe::forget_machine(acct, name);
    crate::agent::forget_machine(acct, name);
    crate::exec::forget_machine(acct, name);
}

/// `colab stop` for a held machine. When the CLI has no record of the session, the machine is
/// stopped by its endpoint, under which Colab's list still has it; when it is not on that list
/// either, there is nothing left to stop.
async fn stop_machine(acct: &Acct, held: &HeldSession) -> Result<(), String> {
    let out = match colab::simple(acct, &["stop", "-s", held.name.as_str()], 120).await {
        Ok(out) if out.ok() => return Ok(()),
        Ok(out) => out,
        Err(e) => return Err(format!("{e:#}")),
    };
    let endpoint = held.url.as_deref().and_then(colab::endpoint_of).filter(|_| colab::says_session_gone(&out.combined(), &held.name));
    let Some(endpoint) = endpoint else {
        return Err(format!("colab stop 失败：{}", out.summary()));
    };
    match colab::simple(acct, &["stop", "-s", endpoint], 120).await {
        Ok(by) if by.ok() || colab::says_session_gone(&by.combined(), endpoint) => Ok(()),
        Ok(by) => Err(format!("colab stop 失败：{}", by.summary())),
        Err(e) => Err(format!("{e:#}")),
    }
}

/// Release a held machine with `colab stop` (`name` may be left out when the account holds
/// one). With `force` the machine is only taken off the panel.
pub async fn release(acct: &Acct, name: Option<&str>, force: bool) -> Result<String, String> {
    let held = acct.pick_machine(name)?;
    let kept_alive = keepalive_stop(acct, &held.name).await;
    if !force {
        // no look of `session_gone` meanwhile: what the CLI says about the session is dealt with here
        let _looking = Looking::claim(&held.name);
        if let Err(e) = stop_machine(acct, &held).await {
            // the machine is still there: it must not be left without its keep-alive
            if kept_alive {
                let _ = keepalive_start(acct, &held.name);
            }
            return Err(e);
        }
    }
    let action = if force { "从面板移除机器" } else { "释放机器" };
    let (_, saved) = take_machine(acct, &held.name, action);
    let msg = if force {
        format!("已从面板移除会话 {}（未调用 colab stop）", held.name)
    } else {
        format!("已释放机器 {}", held.name)
    };
    let msg = saved.message(msg);
    acct.log("info", &msg);
    forget(acct, &held.name);
    Ok(msg)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_confirmed_list_of_known_machines_allows_a_pending_grab() {
        let known: HeldSession = serde_json::from_value(serde_json::json!({
            "name":"l4", "label":"GPU L4", "url":"https://example.com/tun/m/gpu-l4-a", "since":1, "keepalive_failures":0
        })).unwrap();
        let held = [known];
        assert_eq!(resume_blocker("[colab] No active sessions found on server.", &[]), None);
        assert!(resume_blocker("unknown output", &[]).is_some());
        assert_eq!(resume_blocker("[?] gpu-l4-a | Hardware: L4", &held), None);
        assert!(resume_blocker("[l4] gpu-l4-b | Hardware: L4", &held).is_some());
        assert!(resume_blocker("[l4] gpu-l4-a | Hardware: L4\n[?] gpu-l4-b | Hardware: L4", &held).is_some());
    }
    #[test]
    fn session_names_say_the_model_and_the_time() {
        let zone = FixedOffset::east_opt(8 * 3600).unwrap();
        // 2026-12-13 11:11:30 UTC is 19:11 at UTC+8
        let at = Utc.with_ymd_and_hms(2026, 12, 13, 11, 11, 30).unwrap().timestamp_millis();
        let l4 = Candidate { kind: "gpu".into(), model: "L4".into(), ..Candidate::default() };
        assert_eq!(session_name(&l4, at, zone, |_| false), "l4-1213-1911");
        // past midnight there: the next day
        let late = Utc.with_ymd_and_hms(2026, 12, 13, 16, 5, 0).unwrap().timestamp_millis();
        assert_eq!(session_name(&l4, late, zone, |_| false), "l4-1214-0005");
        // a name in use gets a number
        let used = ["l4-1213-1911", "l4-1213-1911-2"];
        assert_eq!(session_name(&l4, at, zone, |n| used.contains(&n)), "l4-1213-1911-3");
        // of the model only letters and digits; no model: the kind
        let tpu = Candidate { kind: "tpu".into(), model: " v5e-1 ".into(), ..Candidate::default() };
        assert_eq!(session_name(&tpu, at, zone, |_| false), "v5e1-1213-1911");
        let cpu = Candidate { kind: "cpu".into(), model: String::new(), ..Candidate::default() };
        assert_eq!(session_name(&cpu, at, zone, |_| false), "cpu-1213-1911");
        assert!(colab::valid_session_name(&session_name(&l4, at, zone, |n| used.contains(&n))));
    }

    #[test]
    fn the_name_of_an_attempt_is_free_again_unless_its_session_may_exist() {
        let take = |name: &str| {
            ISSUED.lock().unwrap().insert(name.to_string());
            IssuedName { name: name.to_string(), keep: false }
        };
        drop(take("test-free-0101-0000"));
        assert!(!ISSUED.lock().unwrap().contains("test-free-0101-0000"));
        let mut unsure = take("test-kept-0101-0000");
        unsure.keep = true;
        drop(unsure);
        assert!(ISSUED.lock().unwrap().contains("test-kept-0101-0000"));
    }

    #[test]
    fn a_machine_is_looked_for_by_one_at_a_time() {
        let first = Looking::claim("test-look-0101-0000");
        assert!(first.is_some());
        // the CLI says it again before the look is over, or the machine is being released
        assert!(Looking::claim("test-look-0101-0000").is_none());
        // another machine is another look
        assert!(Looking::claim("test-look-0101-0001").is_some());
        drop(first);
        assert!(Looking::claim("test-look-0101-0000").is_some());
    }
}
