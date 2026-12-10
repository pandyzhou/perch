//! The grab loop (try candidates round after round) and the keep-alive loop.

use std::time::Duration;

use rand::Rng;
use tokio::sync::watch;

use crate::{
    colab,
    config::Candidate,
    notify,
    state::{now_ms, AppState, HeldSession, Phase, TaskHandle},
};

const KEEPALIVE_CODE: &str = "print('colab-grabber keepalive')\n";
const KEEPALIVE_MAX_FAILURES: u32 = 3;

pub async fn is_running(app: &AppState) -> bool {
    app.task
        .lock()
        .await
        .as_ref()
        .map(|t| !t.join.is_finished())
        .unwrap_or(false)
}

/// Start the background task. If a session is already held, this resumes keep-alive
/// instead of grabbing another machine.
pub async fn start(app: &AppState) -> Result<(), String> {
    let mut task = app.task.lock().await;
    if let Some(t) = task.as_ref() {
        if !t.join.is_finished() {
            return Err("任务已在运行".into());
        }
    }
    let held = app.status().held.is_some();
    let cfg = app.config();
    if held && !cfg.keepalive_enabled {
        return Err("已持有一台机器，但未开启自动保活。如需抢新机器，请先释放当前机器".into());
    }
    if !held && !cfg.candidates.iter().any(|c| c.enabled) {
        return Err("没有启用的候选机型，请先在「任务配置」里添加".into());
    }

    let (tx, rx) = watch::channel(false);
    let a = app.clone();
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

pub async fn stop(app: &AppState) -> bool {
    let handle = app.task.lock().await.take();
    let Some(t) = handle else { return false };
    if t.join.is_finished() {
        return false;
    }
    let _ = t.cancel.send(true);
    let mut join = t.join;
    if tokio::time::timeout(Duration::from_secs(120), &mut join).await.is_err() {
        join.abort();
        app.log("warn", "任务未能在 120 秒内结束，已强制中止");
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

async fn run_task(app: &AppState, mut cancel: watch::Receiver<bool>) {
    let mut resume_hold = app.status().held.is_some();
    if !resume_hold {
        app.update_status(|s| {
            s.started_at = Some(now_ms());
            s.round = 0;
            s.attempts = 0;
            s.last_error = None;
        });
    }
    loop {
        if !resume_hold {
            if !grab(app, &mut cancel).await {
                return;
            }
            if !app.config().keepalive_enabled {
                app.log("info", "未开启自动保活，任务结束。机器保留，用完请在面板里释放");
                return;
            }
        }
        resume_hold = false;
        match hold(app, &mut cancel).await {
            HoldEnd::Cancelled | HoldEnd::Released => return,
            HoldEnd::Lost => {
                if app.config().regrab_on_lost {
                    app.log("info", "会话已丢失，按配置重新开始抢机");
                    continue;
                }
                return;
            }
        }
    }
}

/// Try candidates until one succeeds. Returns true when a machine was obtained.
async fn grab(app: &AppState, cancel: &mut watch::Receiver<bool>) -> bool {
    app.update_status(|s| {
        s.phase = Phase::Grabbing;
        s.keepalive_active = false;
    });
    app.log("info", "开始抢机");
    let mut round: u64 = 0;
    loop {
        // Re-read each round so config edits apply without restarting.
        let cfg = app.config();
        let candidates: Vec<Candidate> = cfg.candidates.iter().filter(|c| c.enabled).cloned().collect();
        if candidates.is_empty() {
            app.log("error", "没有启用的候选机型，任务停止");
            return false;
        }
        round += 1;
        app.update_status(|s| {
            s.round = round;
            s.next_attempt_at = None;
        });

        for cand in &candidates {
            if is_cancelled(cancel) {
                app.log("info", "抢机已停止");
                return false;
            }
            let label = cand.label();
            let name = format!("{}-{}", cfg.session_prefix, now_ms() / 1000);
            app.update_status(|s| {
                s.attempts += 1;
                s.current_try = Some(label.clone());
            });
            app.log("info", format!("第 {round} 轮：尝试 {label}（会话名 {name}）"));

            let mut args = vec!["new".to_string(), "-s".to_string(), name.clone()];
            args.extend(cand.args());
            let env = [("COLAB_CLI_ASSIGN_RETRIES", cfg.cli_assign_retries.to_string())];
            let result = colab::run(
                app,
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
                    app.log("error", &msg);
                    app.update_status(|s| s.last_error = Some(msg));
                }
                Ok(out) if out.ok() => {
                    on_success(app, &name, &label).await;
                    return true;
                }
                Ok(out) if out.cancelled || out.timed_out => {
                    app.log(
                        "warn",
                        if out.cancelled {
                            "已中断进行中的申请，正在确认是否已分配到机器…"
                        } else {
                            "申请超时，正在确认是否已分配到机器…"
                        },
                    );
                    match colab::session_listed(app, &name).await {
                        Some(true) => {
                            on_success(app, &name, &label).await;
                            return true;
                        }
                        Some(false) => {}
                        None => app.log(
                            "warn",
                            "无法确认会话状态，请到「会话」页查看是否有遗留会话，避免持续扣费",
                        ),
                    }
                    if out.cancelled {
                        app.log("info", "抢机已停止");
                        return false;
                    }
                    app.update_status(|s| s.last_error = Some(format!("{label}：申请超时")));
                }
                Ok(out) => {
                    if out.auth_required() {
                        let msg = "Colab 认证失效或未登录，请到「凭证管理」重新登录。任务已停止";
                        app.log("error", msg);
                        app.log("error", colab::truncate(&out.combined(), 800));
                        app.update_status(|s| s.last_error = Some(msg.into()));
                        notify::fire(app, "auth_error", "❌ Colab 认证失效，抢机任务已停止，请重新登录", None);
                        return false;
                    }
                    let summary = out.summary();
                    app.log("warn", format!("{label} 失败：{summary}"));
                    app.update_status(|s| s.last_error = Some(format!("{label}：{summary}")));
                }
            }
        }

        if cfg.max_rounds > 0 && round >= cfg.max_rounds {
            app.log("warn", format!("已达到最大轮数 {}，任务停止", cfg.max_rounds));
            return false;
        }
        let wait = cfg.interval_secs + jitter(cfg.jitter_secs);
        app.update_status(|s| {
            s.current_try = None;
            s.next_attempt_at = Some(now_ms() + (wait as i64) * 1000);
        });
        app.log("info", format!("本轮全部失败，{wait} 秒后开始下一轮"));
        if sleep_or_cancel(cancel, Duration::from_secs(wait)).await {
            app.log("info", "抢机已停止");
            return false;
        }
    }
}

async fn on_success(app: &AppState, name: &str, label: &str) {
    let url = match colab::simple(app, &["url", "-s", name], 60).await {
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
    app.update_status(|s| {
        s.phase = Phase::Holding;
        s.current_try = None;
        s.next_attempt_at = None;
        s.last_error = None;
        s.held = Some(held.clone());
    });
    let msg = format!("✅ 抢到 Colab 机器：{label}（会话 {name}）");
    app.log("success", &msg);
    if let Some(u) = &held.url {
        app.log("info", format!("会话链接：{u}"));
    }
    notify::fire(app, "success", &msg, Some(held));
}

async fn hold(app: &AppState, cancel: &mut watch::Receiver<bool>) -> HoldEnd {
    let Some(first) = app.status().held else { return HoldEnd::Released };
    let name = first.name.clone();
    app.update_status(|s| {
        s.phase = Phase::Holding;
        s.keepalive_active = true;
        s.next_attempt_at = None;
    });
    app.log("info", format!("开始为会话 {name} 保活"));
    let mut failures: u32 = 0;

    loop {
        let cfg = app.config();
        let next = now_ms() + (cfg.keepalive_interval_secs as i64) * 1000;
        app.update_status(|s| s.next_attempt_at = Some(next));
        if sleep_or_cancel(cancel, Duration::from_secs(cfg.keepalive_interval_secs)).await {
            app.log("info", "保活已停止（机器仍保留）");
            return HoldEnd::Cancelled;
        }
        match app.status().held {
            Some(h) if h.name == name => {}
            _ => {
                app.log("info", "会话已被释放，保活结束");
                return HoldEnd::Released;
            }
        }

        let args = vec!["exec".to_string(), "-s".to_string(), name.clone()];
        let result = colab::run(
            app,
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
                app.log("info", "保活已停止（机器仍保留）");
                return HoldEnd::Cancelled;
            }
            Ok(out) => Some(out.summary()),
            Err(e) => Some(format!("{e:#}")),
        };

        match failure {
            None => {
                failures = 0;
                app.update_status(|s| {
                    if let Some(h) = s.held.as_mut() {
                        h.last_keepalive = Some(now_ms());
                        h.keepalive_failures = 0;
                    }
                });
                app.log("info", format!("保活成功：{name}"));
            }
            Some(err) => {
                failures += 1;
                app.update_status(|s| {
                    if let Some(h) = s.held.as_mut() {
                        h.keepalive_failures = failures;
                    }
                });
                app.log("warn", format!("保活失败（连续 {failures} 次）：{err}"));
                if failures >= KEEPALIVE_MAX_FAILURES {
                    match colab::session_listed(app, &name).await {
                        Some(false) => {
                            let msg = format!("⚠️ Colab 会话 {name} 已丢失（可能已被回收）");
                            app.log("error", &msg);
                            let held = app.status().held;
                            app.update_status(|s| {
                                s.held = None;
                                s.keepalive_active = false;
                            });
                            notify::fire(app, "lost", &msg, held);
                            return HoldEnd::Lost;
                        }
                        Some(true) => {
                            app.log("warn", "会话仍在列表中，继续保活");
                            failures = 0;
                        }
                        None => app.log("warn", "无法获取会话列表，下次继续尝试"),
                    }
                }
            }
        }
    }
}

/// Release the held machine with `colab stop`. Stops keep-alive first.
pub async fn release(app: &AppState, force: bool) -> Result<String, String> {
    let Some(held) = app.status().held else { return Err("当前没有持有的机器".into()) };
    stop(app).await;
    if !force {
        let out = colab::simple(app, &["stop", "-s", held.name.as_str()], 120)
            .await
            .map_err(|e| format!("{e:#}"))?;
        if !out.ok() {
            return Err(format!("colab stop 失败：{}", out.summary()));
        }
    }
    app.update_status(|s| {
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
    app.log("info", &msg);
    Ok(msg)
}
