//! Grabbing machines (try candidates round after round) and keeping the held ones alive.
//!
//! An account holds any number of machines. A grab gets one more: one grab runs at a time
//! and ends when it has its machine. Every held machine has its own keep-alive loop, so a
//! grab, a release or a slow keep-alive of one machine never holds up another.

use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, LazyLock, Mutex},
    time::{Duration, Instant},
};

use chrono::{FixedOffset, TimeZone, Utc};
use rand::Rng;
use tokio::sync::{oneshot, watch, MutexGuard};

use crate::{
    colab::{self, Presence},
    config::{Candidate, Config},
    state::{now_ms, Acct, HeldSession, Status},
};

mod lifecycle;
use lifecycle::{check_machine, Check};
pub(crate) use lifecycle::{exec_on_machine, observe, release, restart_kernel};

struct TaskHandle {
    cancel: watch::Sender<bool>,
    join: tokio::task::JoinHandle<()>,
}

/// All task handles and in-flight operations belong to this account, never to the CLI.
#[derive(Default)]
pub(crate) struct MachineTasks {
    grab: tokio::sync::Mutex<Option<TaskHandle>>,
    keepalives: Mutex<HashMap<String, TaskHandle>>,
    operations: Arc<lifecycle::Operations>,
}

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
    let task = acct.rt.machines.grab.lock().await;
    unfinished(&task)
}

/// Whether some enabled candidate row is this account's.
fn has_candidates(acct: &Acct) -> bool {
    acct.config().candidates.iter().any(|c| c.applies_to(acct.id()))
}

/// Start grabbing a machine; the machines already held stay as they are. An account that
/// holds one gets one more only when `another` says so: a machine costs compute units, so
/// a second one must never come from a stale page or a careless call.
/// `Ok(false)` means the caller saw a different configuration; do not start anything.
pub async fn start(acct: &Acct, another: bool, expected: Option<&Config>) -> Result<bool, String> {
    let task = acct.rt.machines.grab.lock().await;
    if unfinished(&task) {
        return Err("已经在抢机了".into());
    }
    let held = acct.status().machines.len();
    if held > 0 && !another {
        return Err(format!(
            "这个账号已经持有 {held} 台机器，没有再抢。要再抢一台，请点「再抢一台」（MCP 传 another=true）"
        ));
    }
    let cfg = acct.config();
    if expected.is_some_and(|old| old != &cfg) {
        return Ok(false);
    }
    if !cfg.candidates.iter().any(|c| c.applies_to(acct.id())) {
        return Err("这个账号没有分到候选机型：在「抢机」页给它分一行".into());
    }
    spawn_grab(acct, task, 1, Some(cfg));
    Ok(true)
}

fn init_grab(s: &mut Status, want: u32) {
    s.grabbing = want;
    s.started_at = Some(now_ms());
    s.round = 0;
    s.attempts = 0;
    s.last_error = None;
}

fn spawn_grab(acct: &Acct, mut slot: MutexGuard<'_, Option<TaskHandle>>, want: u32, first: Option<Config>) {
    let ready = reserve_grab(acct, &mut slot, first.is_none());
    acct.update_status(|s| {
        init_grab(s, want);
        drop(slot); // publish and save only after releasing the task lock
    });
    let _ = ready.send(first);
}

/// Install the handle immediately, but don't let the worker issue `new` until
/// its caller has checkpointed the request and finished any old-machine cleanup.
fn reserve_grab(acct: &Acct, slot: &mut Option<TaskHandle>, resuming: bool) -> oneshot::Sender<Option<Config>> {
    let (ready, start) = oneshot::channel::<Option<Config>>();
    let (tx, mut cancel) = watch::channel(false);
    let a = acct.clone();
    let join = tokio::spawn(async move {
        let Ok(mut first) = start.await else { return };
        if resuming && !can_resume(&a, &mut cancel).await {
            return;
        }
        loop {
            let got = grab(&a, &mut cancel, first.take()).await;
            // Serialize the decision to retire with a loss adding another request.
            let slot = a.rt.machines.grab.lock().await;
            if got && !is_cancelled(&cancel) && a.status().grabbing > 0 {
                continue;
            }
            finish_grab(&a, slot, None);
            return;
        }
    });
    *slot = Some(TaskHandle { cancel: tx, join });
    ready
}

fn finish_grab(acct: &Acct, mut slot: MutexGuard<'_, Option<TaskHandle>>, error: Option<String>) {
    acct.update_status(|s| {
        s.grabbing = 0;
        s.next_attempt_at = None;
        s.current_try = None;
        if let Some(error) = error {
            s.last_error = Some(error);
        }
        *slot = None;
        drop(slot);
    });
}

/// Leave the slot occupied while a cancelled `new` checks whether it got a machine.
/// The worker owns the only receiver, so even a disconnected caller cannot free it early.
pub async fn stop(acct: &Acct) -> bool {
    let (cancel, abort) = {
        let task = acct.rt.machines.grab.lock().await;
        let Some(t) = task.as_ref() else { return false };
        if t.join.is_finished() || t.cancel.send_replace(true) {
            return false;
        }
        (t.cancel.clone(), t.join.abort_handle())
    };
    if tokio::time::timeout(Duration::from_secs(120), cancel.closed()).await.is_err() {
        abort.abort();
        cancel.closed().await;
        let slot = acct.rt.machines.grab.lock().await;
        if slot.as_ref().is_some_and(|t| t.join.id() == abort.id()) {
            finish_grab(acct, slot, None);
            acct.log("warn", "抢机未能在 120 秒内结束，已强制中止");
        }
    }
    true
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
    let error = if is_cancelled(cancel) {
        None
    } else {
        let blocker = match result {
            Ok(out) if out.ok() && !out.auth_required() => resume_blocker(&out.combined(), &acct.status().machines),
            _ => Some("无法向 Colab 核对机器列表"),
        };
        let Some(reason) = blocker else { return true };
        let msg = format!("{reason}，为避免重复申请，未自动恢复抢机。请核对 colab sessions 后手动开始");
        acct.log("warn", &msg);
        Some(msg)
    };
    // Don't leave a dying worker available for a concurrent loss to append work to.
    let slot = acct.rt.machines.grab.lock().await;
    finish_grab(acct, slot, error);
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
        if has_candidates(acct) {
            let task = acct.rt.machines.grab.lock().await;
            spawn_grab(acct, task, status.grabbing, None);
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
    // An attempt drops its reservation only after publishing the held machine.
    // Read both under the same issuance lock so a concurrent account cannot miss both.
    let mut issued = ISSUED.lock().unwrap();
    let mut held = HashSet::new();
    for a in acct.app.all_accts() {
        held.extend(a.status().machines.into_iter().map(|m| m.name));
        // An old deployment and terminal are still keyed by name during cleanup.
        held.extend(a.rt.machines.operations.names());
    }
    let name = session_name(cand, now_ms(), crate::openai::tz_offset(), |n| held.contains(n) || issued.contains(n));
    issued.insert(name.clone());
    IssuedName { name, keep: false }
}

/// Try candidates until one succeeds. Returns true when a machine was obtained.
async fn grab(acct: &Acct, cancel: &mut watch::Receiver<bool>, mut first: Option<Config>) -> bool {
    acct.log("info", if acct.status().machines.is_empty() { "开始抢机" } else { "开始再抢一台机器" });
    let mut round: u64 = 0;
    loop {
        // Round one uses the exact snapshot checked at start, even if another tab edits it before this task runs.
        let cfg = first.take().unwrap_or_else(|| acct.config());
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
                    if settle(acct, &name, cand, cancel).await {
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
                            if settle(acct, &name, cand, cancel).await {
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
                    let summary = if out.allocation_refused() {
                        let held = acct.status().machines.len();
                        format!("Colab 拒绝分配（HTTP 412）。面板中该账号已持有 {held} 台机器，可能达到并发或临时用量限制，也可能是该机型容量不足。请核对活动会话或稍后重试。")
                    } else {
                        out.summary()
                    };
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
async fn settle(acct: &Acct, name: &str, cand: &Candidate, cancel: &mut watch::Receiver<bool>) -> bool {
    let label = cand.label();
    let since = now_ms();
    // the link holds the machine's endpoint, by which Colab's list knows it
    let url = match colab::simple(acct, &["url", "-s", name], 60).await {
        Ok(out) if out.ok() => colab::first_https_url(&out.stdout),
        _ => None,
    };
    let endpoint = url.as_deref().and_then(colab::endpoint_of).map(str::to_string);
    let how = arrival(acct, name, &label, endpoint.as_deref(), cancel).await;
    if how == Arrival::Gone {
        acct.log("warn", format!("⚠️ {label}（会话 {name}）刚分配到就被 Colab 收回了，这次不算抢到"));
        acct.update_status(|s| s.last_error = Some(format!("{label}：刚分配到就被 Colab 收回了")));
        return false;
    }
    on_success(acct, name, cand, url, since, how);
    true
}

/// A machine is held from now on, assigned at `since`. One that did not answer
/// may still get the probe: should the machine answer that with 404, the CLI
/// drops the session, which `lifecycle::observe` then looks into.
fn on_success(acct: &Acct, name: &str, cand: &Candidate, url: Option<String>, since: i64, how: Arrival) {
    let label = cand.label();
    let held = HeldSession {
        name: name.to_string(),
        label: label.clone(),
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
    if how != Arrival::Ready {
        acct.log("warn", format!("{name} 已分配，但还没有连上：先保留着，它是否还在由之后的命令和保活来确认"));
    }
    let probe = acct.app.probe_config().auto_install;
    let preinstall = should_preinstall(cand, how);
    let warm = cand.kind == "gpu" && how == Arrival::Ready && acct.config().gpu_warm;
    if probe || preinstall || warm {
        tokio::spawn(initialize(acct.clone(), held, probe, preinstall, warm));
    }
    if !acct.config().keepalive_enabled {
        acct.log("info", "未开启自动保活。机器保留，用完请在面板里释放");
    } else if let Err(e) = keepalive_start(acct, name) {
        acct.log("warn", format!("{name} 的保活没有启动：{e}"));
    }
}

fn should_preinstall(cand: &Candidate, how: Arrival) -> bool {
    cand.kind == "gpu" && how == Arrival::Ready
}

/// Only the short kernel commands run in sequence. Neither the grab nor a
/// deployment (in particular a text model) waits for this task. After each
/// await the same session name may already belong to a different assignment.
async fn initialize(acct: Acct, held: HeldSession, probe: bool, preinstall: bool, warm: bool) {
    let name = &held.name;
    let current = || {
        !acct.rt.machines.operations.releasing(name)
            && acct.status().machine(name).is_some_and(|m| m.since == held.since && m.url == held.url)
    };
    if probe && current() {
        let _ = crate::probe::install(&acct, Some(name)).await;
    }
    if preinstall && current() {
        start_preinstall(&acct, name, held.since, &current).await;
    }
    if warm && current() {
        let outcome =
            exec_on_machine(&acct, name, crate::warm::control_code(true), Duration::from_secs(60), None).await;
        if !current() {
            return;
        }
        let error = match outcome {
            Ok(out) if out.ok() => {
                for (level, text) in crate::warm::reports(name, &out.stdout, true) {
                    acct.log(level, text);
                }
                return;
            }
            Ok(out) => out.summary(),
            Err(e) => format!("{e:#}"),
        };
        acct.log("warn", format!("{name} 启动显卡占用失败，下次保活时重试：{error}"));
    }
}

/// The ComfyUI pre-installation of a new GPU machine, logged either way.
async fn start_preinstall(acct: &Acct, name: &str, since: i64, current: &impl Fn() -> bool) {
    let code = preinstall_code(since);
    let outcome = exec_on_machine(acct, name, code, Duration::from_secs(60), None).await;
    if !current() {
        return;
    }
    let error = match outcome {
        Ok(out) if out.ok() && out.stdout.contains("COMFY_SETUP_STARTED") => {
            acct.log("info", format!("{name} 已启动 ComfyUI 后台预装（日志：/content/cg/comfy-setup.log）"));
            return;
        }
        Ok(out) => out.summary(),
        Err(e) => format!("{e:#}"),
    };
    acct.log("warn", format!("{name} 启动 ComfyUI 预装失败，部署相关插件时将重试：{error}"));
}

/// Same embedded module as the agent. A distinct temporary file allows the
/// two writers to race; the installer itself takes its lock on the machine.
fn preinstall_code(since: i64) -> String {
    format!(
        r#"def _colab_grabber_comfy_install():
    import os, subprocess, sys, tempfile
    root = '/content/cg'
    lib = root + '/lib'
    os.makedirs(lib, exist_ok=True)
    path = lib + '/comfy_setup.py'
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=lib, delete=False) as f:
        f.write({script})
    os.replace(f.name, path)
    with open(root + '/comfy-setup.log', 'ab') as log:
        proc = subprocess.Popen([sys.executable, '-I', '-u', path, '--preinstall', '{since}'],
                                cwd=root, stdin=subprocess.DEVNULL, stdout=log,
                                stderr=subprocess.STDOUT, start_new_session=True)
    print('COMFY_SETUP_STARTED', proc.pid)
_colab_grabber_comfy_install()
del _colab_grabber_comfy_install
"#,
        script = serde_json::to_string(crate::agent::COMFY_SETUP_PY).unwrap(),
    )
}

/// Restore idle keep-alives on an account that already holds machines, without a new grab.
pub(crate) fn resume_keepalives(acct: &Acct, machines: &[HeldSession]) -> usize {
    machines.iter().filter(|m| !m.keepalive_active && keepalive_start(acct, &m.name).is_ok()).count()
}

/// Start the keep-alive loop of a held machine.
pub fn keepalive_start(acct: &Acct, name: &str) -> Result<(), String> {
    start_keepalive_loop(acct, name, false)
}

fn start_keepalive_loop(acct: &Acct, name: &str, restoring_after_stop: bool) -> Result<(), String> {
    let mut loops = acct.rt.machines.keepalives.lock().unwrap();
    let operations = &acct.rt.machines.operations;
    if restoring_after_stop {
        if !operations.should_restore(name) {
            return Ok(()); // the user explicitly stopped the loop during release
        }
    } else if operations.releasing(name) {
        return Err(format!("会话 {name} 正在释放"));
    }
    if acct.status().machine(name).is_none() {
        return Err(format!("这个账号没有持有机器 {name}"));
    }
    loops.retain(|_, t| !t.join.is_finished());
    if loops.contains_key(name) {
        return Err("这台机器已经在保活".into());
    }
    let (tx, mut rx) = watch::channel(false);
    let (a, session) = (acct.clone(), name.to_string());
    let join = tokio::spawn(async move {
        if matches!(keep_alive(&a, &session, &mut rx).await, HoldEnd::Released) {
            return;
        }
        a.update_runtime_status(Some(&session), "结束保活", |s| {
            if let Some(m) = s.machine_mut(&session) {
                m.keepalive_active = false;
                m.next_keepalive_at = None;
            }
        });
    });
    loops.insert(name.to_string(), TaskHandle { cancel: tx, join });
    Ok(())
}

/// Stop the keep-alive loop of a machine (the machine stays). Returns whether one was running.
pub async fn keepalive_stop(acct: &Acct, name: &str) -> bool {
    stop_keepalive_loop(acct, name, true).await
}

async fn stop_keepalive_loop(acct: &Acct, name: &str, explicit: bool) -> bool {
    let (handle, suppressed) = {
        let mut loops = acct.rt.machines.keepalives.lock().unwrap();
        let suppressed = explicit && acct.rt.machines.operations.suppress_restore(name);
        (loops.remove(name), suppressed)
    };
    let Some(t) = handle else { return suppressed };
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
                return HoldEnd::Released;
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

        match keepalive_round(acct, name, since, cancel).await {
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
                // look is under way already (`lifecycle::observe`), and ends this loop if the machine is gone.
                let expired = lifetime_over(since, now_ms());
                if !unknown && (failures >= KEEPALIVE_MAX_FAILURES || expired) {
                    match check_machine(acct, name).await {
                        Check::Gone => return HoldEnd::Released,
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

/// Pick up the detached installer's one-line result without another command,
/// network callback or polling loop. Never let file I/O fail the keep-alive.
fn keepalive_code(since: i64, gpu_warm: bool) -> String {
    let base = format!(r#"print('colab-grabber keepalive')
def _colab_grabber_comfy_result():
    try:
        import os
        path = '/content/cg/comfy-setup-{since}.result'
        with open(path, 'rb', opener=lambda p, flags: os.open(p, flags | os.O_NONBLOCK | os.O_NOFOLLOW)) as f:
            value = f.read(16)
        os.unlink(path)
        if value in (b'ok', b'failed', b'timeout'):
            print('COMFY_SETUP_RESULT', value.decode('ascii'))
    except Exception:
        pass
_colab_grabber_comfy_result()
del _colab_grabber_comfy_result
"#);
    base + &crate::warm::control_code(gpu_warm)
}

fn preinstall_result(stdout: &str) -> Option<(&'static str, &'static str)> {
    stdout.lines().find_map(|line| match line.trim() {
        "COMFY_SETUP_RESULT ok" => Some(("info", "ComfyUI 预装完成")),
        "COMFY_SETUP_RESULT failed" => Some(("warn", "ComfyUI 预装失败，部署相关插件时将重试（日志：/content/cg/comfy-setup.log）")),
        "COMFY_SETUP_RESULT timeout" => Some(("warn", "ComfyUI 预装超时，部署相关插件时将重试（日志：/content/cg/comfy-setup.log）")),
        _ => None,
    })
}

/// One round of keep-alive: the command, and once more right away when it failed. Now and
/// then a command gets no answer from a machine that is fine (Colab's proxy to the machine
/// stalls for a moment) and the next one gets through, so a round fails only when both do.
async fn keepalive_round(acct: &Acct, name: &str, since: i64, cancel: &mut watch::Receiver<bool>) -> Round {
    let mut first = None;
    let mut unknown = false;
    let gpu_warm = acct.config().gpu_warm;
    loop {
        let result =
            exec_on_machine(acct, name, keepalive_code(since, gpu_warm), KEEPALIVE_TIMEOUT, Some(&mut *cancel)).await;
        let err = match result {
            Ok(out) if out.ok() => {
                if let Some((level, text)) = preinstall_result(&out.stdout) {
                    acct.log(level, format!("{name} {text}"));
                }
                for (level, text) in crate::warm::reports(name, &out.stdout, false) {
                    acct.log(level, text);
                }
                return Round::Alive(first);
            }
            Ok(out) if out.cancelled => return Round::Cancelled,
            Ok(out) => {
                unknown |= out.missing_record.is_some();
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_new_gpu_that_already_answers_gets_a_warmup() {
        let mut cand = Candidate::default();
        assert!(should_preinstall(&cand, Arrival::Ready));
        assert!(!should_preinstall(&cand, Arrival::Silent));
        assert!(!should_preinstall(&cand, Arrival::Gone));
        for other in ["cpu", "tpu"] {
            cand.kind = other.into();
            assert!(!should_preinstall(&cand, Arrival::Ready));
        }
    }

    #[test]
    fn only_a_detached_installers_known_result_is_logged_by_keepalive() {
        assert!(preinstall_code(1234).contains("'--preinstall', '1234'"));
        assert!(keepalive_code(1234, true).contains("comfy-setup-1234.result"));
        assert!(keepalive_code(1234, true).contains("GPU_WARM_STARTED"));
        assert!(keepalive_code(1234, false).contains("GPU_WARM_STOPPED"));
        assert_eq!(preinstall_result("colab-grabber keepalive\n"), None);
        assert_eq!(preinstall_result("COMFY_SETUP_RESULT arbitrary"), None);
        assert_eq!(preinstall_result("colab-grabber keepalive\nCOMFY_SETUP_RESULT ok\n").unwrap().0, "info");
        assert_eq!(preinstall_result("COMFY_SETUP_RESULT failed").unwrap().0, "warn");
        assert_eq!(preinstall_result("COMFY_SETUP_RESULT timeout").unwrap().0, "warn");
    }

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
}
