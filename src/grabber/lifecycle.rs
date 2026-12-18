//! Commands on held machines and reconciliation of the CLI's local records with Colab.
//! A failed command is never replayed here. Only a confirmed loss may request a replacement.

use std::{collections::HashMap, sync::{Arc, Mutex}, time::Duration};

use tokio::sync::watch;

use crate::{
    colab::{self, CliOutput, MissingRecord, Presence},
    state::{now_ms, Acct, HeldSession},
};

/// The agent, probe and keep-alive all run code on an already held machine.
/// A new assignment has a separate arrival check, starting with `ls`, not `exec`.
pub(crate) async fn exec_on_machine(
    acct: &Acct,
    name: &str,
    code: String,
    timeout: Duration,
    cancel: Option<&mut watch::Receiver<bool>>,
) -> anyhow::Result<CliOutput> {
    let args = ["exec".into(), "-s".into(), name.into()];
    let out = colab::run(acct, &args, Some(code), timeout, &[], cancel).await?;
    observe(acct, out.missing_record.as_ref());
    Ok(out)
}

pub(crate) async fn restart_kernel(acct: &Acct, name: &str) -> anyhow::Result<CliOutput> {
    let out = colab::simple(acct, &["restart-kernel", "-s", name], 120).await?;
    observe(acct, out.missing_record.as_ref());
    Ok(out)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Action {
    Check,
    Release,
    ReleaseWithoutResume,
}

/// One registry per account. A claim, never the mutex, lives across subprocesses
/// and snapshot writes. Dropping a cancelled task also returns its claim.
#[derive(Default)]
pub(super) struct Operations(Mutex<HashMap<String, Action>>);

struct Claim {
    operations: Arc<Operations>,
    name: String,
}

impl Operations {
    fn claim(self: &Arc<Self>, name: &str, action: Action) -> Option<Claim> {
        let mut active = self.0.lock().unwrap();
        if active.contains_key(name) {
            return None;
        }
        active.insert(name.to_string(), action);
        Some(Claim { operations: self.clone(), name: name.to_string() })
    }

    pub(super) fn names(&self) -> Vec<String> {
        self.0.lock().unwrap().keys().cloned().collect()
    }

    pub(super) fn releasing(&self, name: &str) -> bool {
        matches!(self.0.lock().unwrap().get(name), Some(Action::Release | Action::ReleaseWithoutResume))
    }

    pub(super) fn should_restore(&self, name: &str) -> bool {
        self.0.lock().unwrap().get(name) == Some(&Action::Release)
    }

    /// A manual stop during `colab stop` overrides a pending automatic restart.
    pub(super) fn suppress_restore(&self, name: &str) -> bool {
        let mut active = self.0.lock().unwrap();
        let Some(action) = active.get_mut(name) else { return false };
        if *action != Action::Release {
            return false;
        }
        *action = Action::ReleaseWithoutResume;
        true
    }
}

impl Drop for Claim {
    fn drop(&mut self) {
        self.operations.0.lock().unwrap().remove(&self.name);
    }
}

/// What a look for a held machine on Colab's list found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Check {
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

/// Both streaming and collected commands report the same signal. Reserve before
/// spawning so simultaneous failures do not queue a second lookup or adoption.
pub(crate) fn observe(acct: &Acct, missing: Option<&MissingRecord>) {
    let Some(MissingRecord(name)) = missing else { return };
    let Some(claim) = acct.rt.machines.operations.claim(name, Action::Check) else { return };
    let acct = acct.clone();
    tokio::spawn(async move {
        reconcile(&acct, claim, Origin::Command).await;
    });
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Origin {
    Command,
    Keepalive,
}

pub(super) async fn check_machine(acct: &Acct, name: &str) -> Check {
    let Some(claim) = acct.rt.machines.operations.claim(name, Action::Check) else { return Check::Pending };
    reconcile(acct, claim, Origin::Keepalive).await
}

async fn reconcile(acct: &Acct, claim: Claim, origin: Origin) -> Check {
    let name = claim.name.as_str();
    if acct.status().machine(name).is_none() {
        return Check::Gone;
    }
    let found = look(acct, name).await;
    if found == Check::NoList && origin == Origin::Command {
        acct.log("warn", format!("命令行工具说找不到会话 {name}，暂时没能向 Colab 确认它是否还在"));
    }
    if found != Check::Gone {
        return found;
    }
    // Removal, cleanup and the decision to replace belong to the same lookup.
    // In particular use the keep-alive state *at removal*, not before `sessions`.
    let enabled = acct.config().regrab_on_lost;
    let candidates = super::has_candidates(acct);
    let mut slot = acct.rt.machines.grab.lock().await;
    let mut ready = None;
    let mut replacing = false;
    let mut taken = None;
    acct.update_runtime_status(Some(name), "移除已丢失的机器", |s| {
        let Some(i) = s.machines.iter().position(|m| m.name == name) else { return };
        let held = s.machines.remove(i);
        // Publish the loss and its replacement in a single snapshot. There is no
        // intervening idle account on which a plain `start` could buy another machine.
        if held.keepalive_active && enabled && candidates {
            if !super::unfinished(&slot) {
                super::init_grab(s, 1);
                ready = Some(super::reserve_grab(acct, &mut slot, false));
                replacing = true;
            } else if slot.as_ref().is_some_and(|t| !*t.cancel.borrow()) {
                s.grabbing = s.grabbing.saturating_add(1);
                replacing = true;
            }
        }
        taken = Some(held);
        drop(slot);
    });
    let Some(held) = taken else { return Check::Gone };
    let msg = if super::lifetime_over(held.since, now_ms()) {
        format!("Colab 会话 {name} 已满 24 小时，被 Colab 回收")
    } else {
        format!("Colab 会话 {name} 已丢失（可能已被回收）")
    };
    acct.log("error", msg);
    let handle = acct.rt.machines.keepalives.lock().unwrap().remove(name);
    if let (Origin::Command, Some(t)) = (origin, handle) {
        t.join.abort(); // the keep-alive's own check returns to its caller instead
    }
    forget(acct, name);
    drop(claim);
    if replacing {
        acct.log("info", "会话已丢失，按配置重新抢一台");
    } else if held.keepalive_active && enabled && !candidates {
        acct.log("warn", "没有启用的候选机型，无法重新抢机");
    }
    if let Some(ready) = ready {
        let _ = ready.send(None);
    }
    Check::Gone
}

/// Look for a held machine on Colab's list (the caller has the `Claim` of it). A machine that is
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
    let endpoint = held.url.as_deref().and_then(colab::endpoint_of).filter(|_| out.missing_record.is_some());
    let Some(endpoint) = endpoint else {
        return Err(format!("colab stop 失败：{}", out.summary()));
    };
    match colab::simple(acct, &["stop", "-s", endpoint], 120).await {
        Ok(by) if by.ok() => Ok(()),
        // Even two missing CLI records do not prove that Colab released a machine.
        Ok(by) if by.missing_record.is_some() => match colab::presence(acct, &held.name, Some(endpoint)).await {
            Presence::Gone => Ok(()),
            _ => Err(format!("无法确认会话 {} 已释放，保留机器记录，请核对 Colab 机器列表", held.name)),
        },
        Ok(by) => Err(format!("colab stop 失败：{}", by.summary())),
        Err(e) => Err(format!("{e:#}")),
    }
}

/// Reserve the machine before stopping its keep-alive. A second release, including
/// a panel-only removal, cannot race the first or an in-flight assignment check.
pub(crate) async fn release(acct: &Acct, name: Option<&str>, force: bool) -> Result<String, String> {
    let held = acct.pick_machine(name)?;
    let claim = acct.rt.machines.operations.claim(&held.name, Action::Release)
        .ok_or_else(|| format!("会话 {} 正在核实或释放，请稍后重试", held.name))?;
    // A previous release could have finished between selecting the machine and claiming it.
    if acct.status().machine(&held.name).is_none_or(|m| m.since != held.since || m.url != held.url) {
        return Err(format!("会话 {} 已变化，请刷新后再操作", held.name));
    }
    // A disconnected HTTP/MCP client must not strand a still-billed machine
    // between stopping its keep-alive and seeing the result of `colab stop`.
    let acct = acct.clone();
    tokio::spawn(async move { release_claimed(&acct, held, claim, force).await })
        .await.map_err(|e| format!("释放任务中断：{e}"))?
}

async fn release_claimed(acct: &Acct, held: HeldSession, _claim: Claim, force: bool) -> Result<String, String> {
    let name = held.name.as_str();
    let kept_alive = super::stop_keepalive_loop(acct, name, false).await;
    if !force {
        if let Err(e) = stop_machine(acct, &held).await {
            if kept_alive {
                if let Err(reason) = super::start_keepalive_loop(acct, name, true) {
                    acct.log("warn", format!("{name} 释放失败后未能恢复保活：{reason}"));
                }
            }
            return Err(e);
        }
    }
    let action = if force { "从面板移除机器" } else { "释放机器" };
    let saved = acct.update_runtime_status(Some(name), action, |s| s.machines.retain(|m| m.name != name));
    let msg = if force {
        format!("已从面板移除会话 {name}（未调用 colab stop）")
    } else {
        format!("已释放机器 {name}")
    };
    let msg = saved.message(msg);
    acct.log("info", &msg);
    forget(acct, name);
    Ok(msg)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_lookup_and_a_release_exclude_each_other_only_on_the_same_machine() {
        let a = Arc::new(Operations::default());
        let b = Arc::new(Operations::default());
        let check = a.claim("l4", Action::Check).unwrap();
        assert!(a.claim("l4", Action::Check).is_none());
        assert!(a.claim("l4", Action::Release).is_none());
        assert!(a.claim("t4", Action::Release).is_some());
        assert!(b.claim("l4", Action::Release).is_some());
        drop(check);
        let release = a.claim("l4", Action::Release).unwrap();
        assert!(a.releasing("l4"));
        assert!(a.should_restore("l4"));
        assert!(a.suppress_restore("l4"));
        assert!(!a.should_restore("l4"));
        assert!(a.releasing("l4"));
        assert!(a.claim("l4", Action::Check).is_none());
        assert!(a.claim("l4", Action::Release).is_none());
        drop(release);
        assert!(!a.releasing("l4"));
        assert!(a.claim("l4", Action::Check).is_some());
    }
}
