//! The grab loop (try candidates round after round) and the keep-alive loop.

use std::time::Duration;

use rand::Rng;
use tokio::sync::watch;

use crate::{
    colab,
    config::Candidate,
    notify,
    state::{now_ms, Acct, HeldSession, Phase, TaskHandle},
};

const KEEPALIVE_CODE: &str = "print('colab-grabber keepalive')\n";
const KEEPALIVE_MAX_FAILURES: u32 = 3;

pub async fn is_running(acct: &Acct) -> bool {
    acct.rt.task
        .lock()
        .await
        .as_ref()
        .map(|t| !t.join.is_finished())
        .unwrap_or(false)
}

/// Start the background task. If a session is already held, this resumes keep-alive
/// instead of grabbing another machine.
pub async fn start(acct: &Acct) -> Result<(), String> {
    let mut task = acct.rt.task.lock().await;
    if let Some(t) = task.as_ref() {
        if !t.join.is_finished() {
            return Err("任务已在运行".into());
        }
    }
    let held = acct.status().held.is_some();
    let cfg = acct.config();
    if held && !cfg.keepalive_enabled {
        return Err("已持有一台机器，但未开启自动保活。如需抢新机器，请先释放当前机器".into());
    }
    if !held && !cfg.candidates.iter().any(|c| c.enabled) {
        return Err("没有启用的候选机型，请先在「任务配置」里添加".into());
    }

    let (tx, rx) = watch::channel(false);
    let a = acct.clone();
    let join = tokio::spawn(async move {
        run_task(&a, rx).await;
        a.update_status(|s| {
            s.phase = if s.held.is_some() { Phase::Holding } else { Phase::Idle };
            s.keepalive_active = false;
            s.next_attempt_at = None;
            s.current_try = None;
        });
    });
    *task = Some(TaskHandle { cancel: tx, join });
    Ok(())
}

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
        acct.log("warn", "任务未能在 120 秒内结束，已强制中止");
    }
    true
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

async fn run_task(acct: &Acct, mut cancel: watch::Receiver<bool>) {
    let mut resume_hold = acct.status().held.is_some();
    if !resume_hold {
        acct.update_status(|s| {
            s.started_at = Some(now_ms());
            s.round = 0;
            s.attempts = 0;
            s.last_error = None;
        });
    }
    loop {
        if !resume_hold {
            if !grab(acct, &mut cancel).await {
                return;
            }
            if !acct.config().keepalive_enabled {
                acct.log("info", "未开启自动保活，任务结束。机器保留，用完请在面板里释放");
                return;
            }
        }
        resume_hold = false;
        match hold(acct, &mut cancel).await {
            HoldEnd::Cancelled | HoldEnd::Released => return,
            HoldEnd::Lost => {
                if acct.config().regrab_on_lost {
                    acct.log("info", "会话已丢失，按配置重新开始抢机");
                    continue;
                }
                return;
            }
        }
    }
}

/// Try candidates until one succeeds. Returns true when a machine was obtained.
async fn grab(acct: &Acct, cancel: &mut watch::Receiver<bool>) -> bool {
    acct.update_status(|s| {
        s.phase = Phase::Grabbing;
        s.keepalive_active = false;
    });
    acct.log("info", "开始抢机");
    let mut round: u64 = 0;
    loop {
        // Re-read each round so config edits apply without restarting.
        let cfg = acct.config();
        let candidates: Vec<Candidate> = cfg.candidates.iter().filter(|c| c.enabled).cloned().collect();
        if candidates.is_empty() {
            acct.log("error", "没有启用的候选机型，任务停止");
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
                            "无法确认会话状态，请到「会话」页查看是否有遗留会话，避免持续扣费",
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
    };
    acct.update_status(|s| {
        s.phase = Phase::Holding;
        s.current_try = None;
        s.next_attempt_at = None;
        s.last_error = None;
        s.held = Some(held.clone());
    });
    let msg = format!("✅ 抢到 Colab 机器：{label}（会话 {name}）");
    acct.log("success", &msg);
    if let Some(u) = &held.url {
        acct.log("info", format!("会话链接：{u}"));
    }
    notify::fire(acct, "success", &msg, Some(held));
    crate::usage::refresh_soon(acct);
    if acct.app.probe_config().auto_install {
        crate::probe::install_soon(acct);
    }
    if acct.comfy_settings().auto_deploy {
        crate::comfy::deploy_soon(acct);
    }
}

async fn hold(acct: &Acct, cancel: &mut watch::Receiver<bool>) -> HoldEnd {
    let Some(first) = acct.status().held else { return HoldEnd::Released };
    let name = first.name.clone();
    acct.update_status(|s| {
        s.phase = Phase::Holding;
        s.keepalive_active = true;
        s.next_attempt_at = None;
    });
    acct.log("info", format!("开始为会话 {name} 保活"));
    let mut failures: u32 = 0;

    loop {
        let cfg = acct.config();
        let next = now_ms() + (cfg.keepalive_interval_secs as i64) * 1000;
        acct.update_status(|s| s.next_attempt_at = Some(next));
        if sleep_or_cancel(cancel, Duration::from_secs(cfg.keepalive_interval_secs)).await {
            acct.log("info", "保活已停止（机器仍保留）");
            return HoldEnd::Cancelled;
        }
        match acct.status().held {
            Some(h) if h.name == name => {}
            _ => {
                acct.log("info", "会话已被释放，保活结束");
                return HoldEnd::Released;
            }
        }

        if crate::exec::is_running(acct) {
            // the kernel is busy with a user command, which keeps the machine active anyway
            acct.log("info", "机器上正在执行代码，本轮保活跳过");
            continue;
        }

        let args = vec!["exec".to_string(), "-s".to_string(), name.clone()];
        let result = colab::run(
            acct,
            &args,
            Some(KEEPALIVE_CODE.to_string()),
            Duration::from_secs(180),
            &[],
            Some(&mut *cancel),
        )
        .await;

        let failure = match result {
            Ok(out) if out.ok() => None,
            Ok(out) if out.cancelled => {
                acct.log("info", "保活已停止（机器仍保留）");
                return HoldEnd::Cancelled;
            }
            Ok(out) => Some(out.summary()),
            Err(e) => Some(format!("{e:#}")),
        };

        match failure {
            None => {
                failures = 0;
                acct.update_status(|s| {
                    if let Some(h) = s.held.as_mut() {
                        h.last_keepalive = Some(now_ms());
                        h.keepalive_failures = 0;
                    }
                });
                acct.log("info", format!("保活成功：{name}"));
            }
            Some(err) => {
                failures += 1;
                acct.update_status(|s| {
                    if let Some(h) = s.held.as_mut() {
                        h.keepalive_failures = failures;
                    }
                });
                acct.log("warn", format!("保活失败（连续 {failures} 次）：{err}"));
                if failures >= KEEPALIVE_MAX_FAILURES {
                    match colab::session_listed(acct, &name).await {
                        Some(false) => {
                            let msg = format!("⚠️ Colab 会话 {name} 已丢失（可能已被回收）");
                            acct.log("error", &msg);
                            let held = acct.status().held;
                            acct.update_status(|s| {
                                s.held = None;
                                s.keepalive_active = false;
                            });
                            notify::fire(acct, "lost", &msg, held);
                            crate::usage::refresh_soon(acct);
                            crate::probe::forget_machine(acct, &name);
                            crate::comfy::forget_machine(acct, &name);
                            return HoldEnd::Lost;
                        }
                        Some(true) => {
                            acct.log("warn", "会话仍在列表中，继续保活");
                            failures = 0;
                        }
                        None => acct.log("warn", "无法获取会话列表，下次继续尝试"),
                    }
                }
            }
        }
    }
}

/// Release the held machine with `colab stop`. Stops keep-alive first.
pub async fn release(acct: &Acct, force: bool) -> Result<String, String> {
    let Some(held) = acct.status().held else { return Err("当前没有持有的机器".into()) };
    stop(acct).await;
    if !force {
        let out = colab::simple(acct, &["stop", "-s", held.name.as_str()], 120)
            .await
            .map_err(|e| format!("{e:#}"))?;
        if !out.ok() {
            return Err(format!("colab stop 失败：{}", out.summary()));
        }
    }
    acct.update_status(|s| {
        s.held = None;
        s.phase = Phase::Idle;
        s.keepalive_active = false;
        s.next_attempt_at = None;
    });
    let msg = if force {
        format!("已从面板移除会话 {}（未调用 colab stop）", held.name)
    } else {
        format!("已释放机器 {}", held.name)
    };
    acct.log("info", &msg);
    crate::usage::refresh_soon(acct);
    crate::probe::forget_machine(acct, &held.name);
    crate::comfy::forget_machine(acct, &held.name);
    Ok(msg)
}
