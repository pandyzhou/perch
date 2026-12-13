//! Grabbing machines (try candidates round after round) and keeping the held ones alive.
//!
//! An account holds any number of machines. A grab gets one more: one grab runs at a time
//! and ends when it has its machine. Every held machine has its own keep-alive loop, so a
//! grab, a release or a slow keep-alive of one machine never holds up another.

use std::time::Duration;

use rand::Rng;
use tokio::sync::watch;

use crate::{
    colab,
    config::Candidate,
    state::{now_ms, Acct, HeldSession, TaskHandle},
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

fn unfinished(task: &Option<TaskHandle>) -> bool {
    task.as_ref().map(|t| !t.join.is_finished()).unwrap_or(false)
}

pub async fn is_grabbing(acct: &Acct) -> bool {
    let task = acct.rt.task.lock().await;
    unfinished(&task)
}

/// Whether some candidate row is for this account (its own, or one for every account).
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
        return Err("这个账号没有可用的候选机型：在「抢机」页给它分一行机型，或者留一行不指定账号".into());
    }
    spawn_grab(acct, &mut task, 1);
    Ok(())
}

/// Run a grab for `want` machines in the background.
fn spawn_grab(acct: &Acct, slot: &mut Option<TaskHandle>, want: u32) {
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
        while grab(&a, &mut cancel).await {
            let mut more = false;
            a.update_status(|s| {
                s.grabbing = s.grabbing.saturating_sub(1);
                more = s.grabbing > 0;
            });
            if !more {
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
    spawn_grab(acct, &mut task, 1);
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
            spawn_grab(acct, &mut task, status.grabbing);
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

/// Try candidates until one succeeds. Returns true when a machine was obtained.
async fn grab(acct: &Acct, cancel: &mut watch::Receiver<bool>) -> bool {
    acct.log("info", if acct.status().machines.is_empty() { "开始抢机" } else { "开始再抢一台机器" });
    let mut round: u64 = 0;
    loop {
        // Re-read each round so config edits apply without restarting.
        let cfg = acct.config();
        // the rows for this account, and those for every account, in their order
        let candidates: Vec<Candidate> = cfg.candidates.iter().filter(|c| c.applies_to(acct.id())).cloned().collect();
        if candidates.is_empty() {
            acct.log("error", "这个账号没有可用的候选机型，任务停止");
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
            let name = format!("{}-{}", cfg.session_prefix, now_ms() / 1000);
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
                    on_success(acct, &name, &label).await;
                    return true;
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
                    match colab::session_listed(acct, &name).await {
                        Some(true) => {
                            on_success(acct, &name, &label).await;
                            return true;
                        }
                        Some(false) => {}
                        None => acct.log(
                            "warn",
                            "无法确认会话状态，请用 colab sessions（或 MCP 的 list_sessions）确认是否有遗留会话，避免持续扣费",
                        ),
                    }
                    if out.cancelled {
                        acct.log("info", "抢机已停止");
                        return false;
                    }
                    acct.update_status(|s| s.last_error = Some(format!("{label}：申请超时")));
                }
                Ok(out) => {
                    if out.auth_required() {
                        let msg = "Colab 认证失效或未登录，请到「凭证管理」重新登录。任务已停止";
                        acct.log("error", msg);
                        acct.log("error", colab::truncate(&out.combined(), 800));
                        acct.update_status(|s| s.last_error = Some(msg.into()));
                        notify::fire(acct, "auth_error", "❌ Colab 认证失效，抢机任务已停止，请重新登录", None);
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

async fn on_success(acct: &Acct, name: &str, label: &str) {
    let url = match colab::simple(acct, &["url", "-s", name], 60).await {
        Ok(out) if out.ok() => colab::first_https_url(&out.stdout),
        _ => None,
    };
    let held = HeldSession {
        name: name.to_string(),
        label: label.to_string(),
        url,
        since: now_ms(),
        last_keepalive: None,
        keepalive_failures: 0,
        keepalive_active: false,
        next_keepalive_at: None,
    };
    acct.update_status(|s| {
        s.current_try = None;
        s.next_attempt_at = None;
        s.last_error = None;
        s.machines.retain(|m| m.name != held.name);
        s.machines.push(held.clone());
    });
    let msg = format!("✅ 抢到 Colab 机器：{label}（会话 {name}）");
    acct.log("success", &msg);
    if let Some(u) = &held.url {
        acct.log("info", format!("会话链接：{u}"));
    }
    notify::fire(acct, "success", &msg, Some(held));
    crate::colab::usage::refresh_soon(acct);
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
        a.update_status(|s| {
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
        acct.update_status(|s| {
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
    acct.update_status(|s| {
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
        acct.update_status(|s| {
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
            let listed = tokio::select! {
                l = colab::session_listed(acct, name) => l,
                _ = colab::wait_cancel(&mut *cancel) => {
                    acct.log("info", format!("{name} 的保活已停止（机器仍保留）"));
                    return HoldEnd::Cancelled;
                }
            };
            if listed == Some(false) {
                return lost(acct, name, true);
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
                acct.update_status(|s| {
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
            Round::Failed(first, second) => {
                failures += 1;
                acct.update_status(|s| {
                    if let Some(m) = s.machine_mut(name) {
                        m.keepalive_failures = failures;
                    }
                });
                acct.log("warn", format!("保活失败（{name}，连续 {failures} 次）：{first}；重试：{second}"));
                // a round now and then fails on a machine that is fine, so it takes several
                // failed rounds in a row to look; near and past the end of the machine's
                // 24 hours one is enough
                let expired = lifetime_over(since, now_ms());
                if failures >= KEEPALIVE_MAX_FAILURES || expired {
                    match colab::session_listed(acct, name).await {
                        Some(false) => return lost(acct, name, expired),
                        Some(true) => {
                            acct.log("warn", format!("会话 {name} 仍在列表中，继续保活"));
                            failures = 0;
                        }
                        None => acct.log("warn", "无法获取会话列表，下次继续尝试"),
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
    /// Both commands failed: what went wrong the first and the second time.
    Failed(String, String),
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
            Ok(out) => out.summary(),
            Err(e) => format!("{e:#}"),
        };
        if let Some(first) = first {
            return Round::Failed(first, err);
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

/// A held machine is gone on Colab's side: it leaves the panel, with a notification.
/// `expired` says that its 24 hours were over.
fn lost(acct: &Acct, name: &str, expired: bool) -> HoldEnd {
    let msg = if expired {
        format!("⚠️ Colab 会话 {name} 已满 24 小时，被 Colab 回收")
    } else {
        format!("⚠️ Colab 会话 {name} 已丢失（可能已被回收）")
    };
    acct.log("error", &msg);
    let taken = take_machine(acct, name);
    notify::fire(acct, "lost", &msg, taken);
    forget(acct, name);
    HoldEnd::Lost
}

/// Take a machine out of the account's list.
fn take_machine(acct: &Acct, name: &str) -> Option<HeldSession> {
    let mut taken = None;
    acct.update_status(|s| {
        if let Some(i) = s.machines.iter().position(|m| m.name == name) {
            taken = Some(s.machines.remove(i));
        }
    });
    taken
}

/// What hangs on a machine that is no longer held: its probe, its agent and the plugins
/// deployed there, code run on it.
fn forget(acct: &Acct, name: &str) {
    crate::colab::usage::refresh_soon(acct);
    crate::probe::forget_machine(acct, name);
    crate::agent::forget_machine(acct, name);
    crate::exec::forget_machine(acct, name);
}

/// Release a held machine with `colab stop` (`name` may be left out when the account holds
/// one). With `force` the machine is only taken off the panel.
pub async fn release(acct: &Acct, name: Option<&str>, force: bool) -> Result<String, String> {
    let held = acct.pick_machine(name)?;
    let kept_alive = keepalive_stop(acct, &held.name).await;
    if !force {
        let failure = match colab::simple(acct, &["stop", "-s", held.name.as_str()], 120).await {
            Ok(out) if out.ok() => None,
            Ok(out) => Some(format!("colab stop 失败：{}", out.summary())),
            Err(e) => Some(format!("{e:#}")),
        };
        if let Some(e) = failure {
            // the machine is still there: it must not be left without its keep-alive
            if kept_alive {
                let _ = keepalive_start(acct, &held.name);
            }
            return Err(e);
        }
    }
    take_machine(acct, &held.name);
    let msg = if force {
        format!("已从面板移除会话 {}（未调用 colab stop）", held.name)
    } else {
        format!("已释放机器 {}", held.name)
    };
    acct.log("info", &msg);
    forget(acct, &held.name);
    Ok(msg)
}

// ---------- webhook notifications (was notify.rs) ----------

pub mod notify {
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
}
