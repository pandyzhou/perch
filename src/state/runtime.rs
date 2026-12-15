//! Startup validation and the single writer for runtime.json. A failed checkpoint
//! never asks the CLI or an agent to repeat an operation.

use std::{
    collections::BTreeMap,
    fs, io,
    path::Path,
    sync::{atomic::{AtomicU64, Ordering}, Mutex},
    time::Duration,
};

use serde_json::Value;

use super::{AppConfig, AppState, RuntimeEntry, RuntimeSnapshot, DEFAULT_ACCOUNT_ID, RUNTIME_FILE};
use crate::config::{read_object, valid_account_id};

impl RuntimeSnapshot {
    pub(crate) fn load(dir: &Path, cfg: &AppConfig) -> anyhow::Result<Self> {
        let path = dir.join(RUNTIME_FILE);
        let Some(root) = read_object(&path)? else { return Ok(Self(BTreeMap::new())) };
        let incompatible = || anyhow::anyhow!("{} 结构不兼容：请检查账号、机器和部署记录", path.display());
        let field = |key: &String| matches!(key.as_str(), "machines" | "held" | "grabbing" | "resume" | "probe" | "probes" | "agents");
        // Before multi-account support the root was the default account's entry.
        // Never ignore sibling accounts when a stray legacy key is present.
        let entries = if root.contains_key("held") || root.contains_key("resume") {
            if !root.keys().all(field) {
                return Err(incompatible());
            }
            let entry: RuntimeEntry = serde_json::from_value(Value::Object(root)).map_err(|_| incompatible())?;
            BTreeMap::from([(DEFAULT_ACCOUNT_ID.to_string(), entry)])
        } else {
            // All fields are optional, so serde alone would accept unrelated objects.
            let mut entries = BTreeMap::new();
            for (id, entry) in root {
                let fields = entry.as_object().ok_or_else(incompatible)?;
                if !valid_account_id(&id) || (!fields.is_empty() && !fields.keys().any(field)) {
                    return Err(incompatible());
                }
                entries.insert(id, serde_json::from_value(entry).map_err(|_| incompatible())?);
            }
            entries
        };
        // A deleted account may have left an empty entry. Never silently drop
        // a billed machine or resume a grab under another account.
        for (id, entry) in &entries {
            if cfg.account(id).is_none() && (!entry.machines.is_empty() || entry.held.is_some() || entry.grabbing > 0 || entry.resume) {
                anyhow::bail!("{} 结构不兼容：账号 {id} 仍有机器或任务，但配置中没有这个账号", path.display());
            }
        }
        Ok(Self(entries))
    }
}

/// The remote operation has its own outcome. Only add a warning to its usual
/// success message if the corresponding local state is not yet on disk.
pub(crate) enum SaveOutcome {
    Saved,
    Pending,
}

impl SaveOutcome {
    pub(crate) fn message(self, mut message: String) -> String {
        if matches!(self, Self::Pending) {
            message.push_str("（运行状态尚未保存，请勿重复操作，重启面板前请检查日志）");
        }
        message
    }
}

const RETRY_SECONDS: [u64; 3] = [1, 2, 4];

#[derive(Default)]
pub(super) struct RuntimeStore {
    // Announce a change before waiting for the writer. The current owner can
    // then cover several callers in one snapshot, even during a slow rename.
    requested: AtomicU64,
    writer: Mutex<Writer>,
}

#[derive(Default)]
struct Writer {
    saved: u64,
    json: Vec<u8>,
    // The one outstanding timer owns the retry. New requests only mark dirty.
    waiting: Option<(usize, String)>,
}

#[derive(Debug)]
struct Failure {
    reason: String,
    next: Option<u64>,
}

impl RuntimeStore {
    fn flush(
        &self,
        retry: bool,
        snapshot: impl Fn() -> io::Result<Vec<u8>>,
        replace: impl Fn(&[u8]) -> io::Result<()>,
    ) -> Result<(), Failure> {
        if !retry {
            self.requested.fetch_add(1, Ordering::Release);
        }
        let mut writer = self.writer.lock().unwrap();
        if let (false, Some((_, reason))) = (retry, &writer.waiting) {
            return Err(Failure { reason: reason.clone(), next: None });
        }
        let attempt = writer.waiting.take().map_or(0, |(n, _)| n);
        loop {
            let target = self.requested.load(Ordering::Acquire);
            if target == writer.saved {
                return Ok(());
            }
            let result = snapshot().and_then(|bytes| {
                if bytes != writer.json {
                    replace(&bytes)?;
                    writer.json = bytes;
                }
                Ok(())
            });
            if let Err(e) = result {
                let reason = e.to_string();
                let next = RETRY_SECONDS.get(attempt).copied();
                if next.is_some() {
                    writer.waiting = Some((attempt + 1, reason.clone()));
                }
                return Err(Failure { reason, next });
            }
            writer.saved = target;
        }
    }
}

fn replace_file(dir: &Path, bytes: &[u8]) -> io::Result<()> {
    let tmp = dir.join("runtime.json.tmp");
    fs::write(&tmp, bytes).map_err(|e| io::Error::new(e.kind(), format!("写入临时文件失败：{e}")))?;
    super::restrict_permissions(&tmp);
    fs::rename(&tmp, dir.join(RUNTIME_FILE)).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        io::Error::new(e.kind(), format!("替换 {RUNTIME_FILE} 失败：{e}"))
    })
}

impl AppState {
    fn flush_runtime(&self, retry: bool) -> Result<(), Failure> {
        self.runtime.flush(retry, || self.runtime_json(), |bytes| replace_file(&self.data_dir, bytes))
    }

    pub(crate) fn persist_runtime(&self, account: Option<&str>, session: Option<&str>, action: &str) -> SaveOutcome {
        let Err(failure) = self.flush_runtime(false) else { return SaveOutcome::Saved };
        let account = account.map(str::to_owned);
        let context = match session {
            Some(name) => format!("{action}（会话 {name}）"),
            None => action.to_string(),
        };
        self.push_log(account.clone(), "error", format!("{context}：运行状态保存失败，等待重试：{}", failure.reason));
        if let Some(mut delay) = failure.next {
            let app = self.clone();
            tokio::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(delay)).await;
                    match app.flush_runtime(true) {
                        Ok(()) => {
                            app.push_log(account, "info", "运行状态已恢复保存".into());
                            return;
                        }
                        Err(Failure { next: Some(next), .. }) => delay = next,
                        Err(e) => {
                            app.push_log(account, "error", format!("{context}：运行状态保存失败，已达重试上限。请检查数据目录，下一次状态变化时再保存：{}", e.reason));
                            return;
                        }
                    }
                }
            });
        }
        SaveOutcome::Pending
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::{Cell, RefCell};

    fn in_dir(test: impl FnOnce(&Path)) {
        let dir = std::env::temp_dir().join(format!("cg-runtime-{}", crate::auth::random_token(16)));
        fs::create_dir(&dir).unwrap();
        test(&dir);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_new_change_during_replace_is_checkpointed_before_releasing_the_writer() {
        let store = RuntimeStore::default();
        let current = Cell::new(1u8);
        let writes = RefCell::new(Vec::new());
        let snapshot = || Ok(vec![current.get()]);
        let replace = |bytes: &[u8]| {
            assert!(store.writer.try_lock().is_err());
            writes.borrow_mut().push(bytes[0]);
            if bytes[0] == 1 {
                // Deterministic interleaving: two callers mark dirty while the
                // first rename is in progress, before they can take the lock.
                current.set(2);
                store.requested.fetch_add(1, Ordering::Release);
                current.set(3);
                store.requested.fetch_add(1, Ordering::Release);
            }
            Ok(())
        };
        store.flush(false, snapshot, replace).unwrap();
        assert_eq!(store.writer.lock().unwrap().saved, 3);
        store.flush(false, snapshot, replace).unwrap(); // same content
        assert_eq!(writes.into_inner(), [1, 3]);
    }

    #[test]
    fn failed_write_and_failed_replace_keep_the_old_file_and_retry_the_latest_state() {
        in_dir(|dir| {
            let store = RuntimeStore::default();
            let path = dir.join(RUNTIME_FILE);
            let tmp = dir.join("runtime.json.tmp");
            let write = |bytes: &[u8]| replace_file(dir, bytes);
            store.flush(false, || Ok(b"old".to_vec()), write).unwrap();
            fs::create_dir(&tmp).unwrap();
            let failed = store.flush(false, || Ok(b"first".to_vec()), write).unwrap_err();
            assert_eq!(failed.next, Some(1));
            assert_eq!(fs::read(&path).unwrap(), b"old");
            fs::remove_dir(&tmp).unwrap();
            // No second timer or parallel write when a change arrives during backoff.
            let waiting = store.flush(false, || panic!("waiting for retry"), write).unwrap_err();
            assert_eq!(waiting.next, None);
            let failed = store.flush(true, || Ok(b"second".to_vec()), |bytes| {
                fs::write(&tmp, bytes)?;
                Err(io::Error::other("rename failed"))
            }).unwrap_err();
            assert_eq!(failed.next, Some(2));
            assert_eq!(store.writer.lock().unwrap().saved, 1);
            assert_eq!(fs::read(&path).unwrap(), b"old");
            store.flush(true, || Ok(b"second".to_vec()), write).unwrap();
            assert_eq!(fs::read(path).unwrap(), b"second");
            assert_eq!(store.writer.lock().unwrap().saved, 3);
            assert!(!tmp.exists());
        });
    }

    #[test]
    fn exhausted_retries_leave_the_store_dirty_until_the_next_change() {
        let store = RuntimeStore::default();
        for (retry, delay) in [(false, Some(1)), (true, Some(2)), (true, Some(4)), (true, None)] {
            let failed = store.flush(retry, || Ok(vec![1]), |_| Err(io::Error::other("full"))).unwrap_err();
            assert_eq!(failed.next, delay);
        }
        assert_eq!(store.writer.lock().unwrap().saved, 0);
        assert_eq!(store.requested.load(Ordering::Acquire), 1);
        store.flush(false, || Ok(vec![2]), |_| Ok(())).unwrap();
        assert_eq!(store.writer.lock().unwrap().json, [2]);
    }

    #[test]
    fn only_absent_files_are_a_first_start() {
        in_dir(|dir| {
            let cfg = crate::config::load(dir).unwrap();
            assert!(RuntimeSnapshot::load(dir, &cfg).unwrap().0.is_empty());
            for name in ["config.json", RUNTIME_FILE] {
                let file = dir.join(name);
                fs::create_dir(&file).unwrap();
                assert!(read_object(&file).is_err());
                fs::remove_dir(&file).unwrap();
                for input in ["", "{", "null", "[]", r#"{"unrelated":42}"#] {
                    fs::write(&file, input).unwrap();
                    if name == RUNTIME_FILE {
                        assert!(RuntimeSnapshot::load(dir, &cfg).is_err());
                    } else {
                        assert!(crate::config::load(dir).is_err());
                    }
                    assert_eq!(fs::read_to_string(&file).unwrap(), input);
                }
                fs::remove_file(&file).unwrap();
            }
        });
    }

    #[test]
    fn restore_all_accounts_without_writing_a_partial_snapshot() {
        in_dir(|dir| {
            fs::write(dir.join("config.json"), include_bytes!("../../tests/smoke/data-2026-12-12/config.json")).unwrap();
            let mut old: Value = serde_json::from_str(include_str!("../../tests/smoke/data-2026-12-12/runtime.json")).unwrap();
            old["awork1234"]["grabbing"] = json!(2);
            let original = serde_json::to_vec_pretty(&old).unwrap();
            let file = dir.join(RUNTIME_FILE);
            fs::write(&file, &original).unwrap();
            let cfg = crate::config::load(dir).unwrap();
            let snapshot = RuntimeSnapshot::load(dir, &cfg).unwrap();
            let app = AppState::new(dir.to_owned(), cfg, String::new(), String::new());
            let resume = app.restore_runtime(snapshot);
            assert_eq!(resume.len(), 2);
            assert_eq!(fs::read(&file).unwrap(), original);
            let roundtrip: Value = serde_json::from_slice(&app.runtime_json().unwrap()).unwrap();
            assert_eq!(roundtrip["awork1234"]["grabbing"], 2);
            let first = &roundtrip["default"];
            assert_eq!(first["machines"][0], first["held"]);
            assert_eq!(first["resume"], true);
            assert_eq!(first["agents"][0]["instances"][0]["plugin"], "moss-image");
            assert_eq!(first["agents"][0]["instances"][0]["ready"], true);
        });
    }

    #[test]
    fn legacy_held_and_single_probe_survive_a_round_trip() {
        in_dir(|dir| {
            let legacy = json!({
                "held": {"name":"old", "label":"GPU L4", "since":1, "keepalive_failures":0},
                "resume": true,
                "probe": {"session":"old", "token_hash":"fixture"}
            });
            fs::write(dir.join(RUNTIME_FILE), legacy.to_string()).unwrap();
            let cfg = AppConfig::default();
            let snapshot = RuntimeSnapshot::load(dir, &cfg).unwrap();
            let app = AppState::new(dir.to_owned(), cfg, String::new(), String::new());
            assert_eq!(app.restore_runtime(snapshot).len(), 1);
            let v: Value = serde_json::from_slice(&app.runtime_json().unwrap()).unwrap();
            assert_eq!(v["default"]["held"]["keepalive_active"], true);
            assert_eq!(v["default"]["probes"][0]["session"], "old");
            assert!(v["default"].get("probe").is_none());
        });
    }
}
