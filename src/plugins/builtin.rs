//! Bundled plugins: install missing copies and update only those still matching their record.

use std::{path::{Path, PathBuf}, sync::LazyLock};

use serde_json::Value;

use crate::{config::AppConfig, state::AppState};
use super::{
    package_signature, packages::{copy_dir, load_dir, swap_in, temp_dir},
    plugins_root, problems_error, reload,
};

pub struct Builtin {
    pub id: String,
    pub name: String,
    pub version: String,
    pub dir: PathBuf,
    /// Its package signature.
    pub sig: String,
}

fn builtin_root() -> PathBuf {
    PathBuf::from(std::env::var("BUILTIN_PLUGINS_DIR").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "plugins".into()))
}

/// The plugins shipped with the panel (the valid ones), and the problems of the others.
static BUILTINS: LazyLock<(Vec<Builtin>, Vec<String>)> = LazyLock::new(|| {
    let (mut ok, mut bad) = (Vec::new(), Vec::new());
    let Ok(entries) = std::fs::read_dir(builtin_root()) else { return (ok, bad) };
    let mut dirs: Vec<PathBuf> =
        entries.flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).map(|e| e.path()).collect();
    dirs.sort();
    for dir in dirs {
        let folder = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let inst = load_dir(&dir, &folder);
        match inst.valid() {
            Some(m) => ok.push(Builtin {
                id: m.id.clone(),
                name: m.name.clone(),
                version: m.version.clone(),
                dir,
                sig: inst.sig.clone(),
            }),
            None => bad.push(format!("内置插件 {folder} 的文件有错误，没有安装：{}", problems_error(&inst.problems))),
        }
    }
    (ok, bad)
});

pub fn builtins() -> &'static [Builtin] {
    &BUILTINS.0
}

/// At startup: every built-in plugin that is not installed and not dismissed is installed.
/// An installed one is never overwritten, the user may have edited it.
pub fn install_builtins(data_dir: &Path, cfg: &mut AppConfig, log: &mut Vec<(&'static str, String)>) {
    for msg in &BUILTINS.1 {
        log.push(("error", msg.clone()));
    }
    let root = plugins_root(data_dir);
    let mut recorded = false;
    for b in builtins() {
        if cfg.plugins_dismissed.contains(&b.id) || root.join(&b.id).exists() {
            continue;
        }
        match replace_with_builtin(data_dir, b) {
            Ok(()) => {
                record_builtin_sig(cfg, &b.id, &b.sig);
                recorded = true;
                log.push(("info", format!("已安装内置插件「{}」{}", b.name, b.version)));
            }
            Err(e) => log.push(("error", format!("安装内置插件「{}」失败：{e}", b.name))),
        }
    }
    if recorded {
        persist_config(data_dir, cfg, log);
    }
}

/// Remember which built-in package an installed plugin came from, so a later start can tell
/// that the copy was never edited.
pub fn record_builtin_sig(cfg: &mut AppConfig, id: &str, sig: &str) {
    cfg.plugins.entry(id.to_string()).or_default().builtin_sig = Some(sig.to_string());
}

/// Startup validated the config before loading built-ins. Do not overwrite a file
/// that became unreadable JSON between that initial check and this save.
pub fn persist_config(data_dir: &Path, cfg: &AppConfig, log: &mut Vec<(&'static str, String)>) {
    let path = data_dir.join("config.json");
    if let Ok(text) = std::fs::read_to_string(&path) {
        if serde_json::from_str::<Value>(&text).is_err() {
            log.push(("warn", "config.json 读不出来，没有记录内置插件的版本".to_string()));
            return;
        }
    }
    if let Err(e) = crate::config::save(data_dir, cfg) {
        log.push(("error", format!("保存 config.json 失败（内置插件的版本没有记下来）：{e}")));
    }
}

/// Put a built-in plugin's files in place: installed, or replacing the installed ones.
pub fn replace_with_builtin(data_dir: &Path, b: &Builtin) -> Result<(), String> {
    let tmp = temp_dir(data_dir)?;
    if let Err(e) = copy_dir(&b.dir, &tmp) {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err(e);
    }
    swap_in(&plugins_root(data_dir), &b.id, &tmp)
}

/// Whether an installed built-in plugin is replaced by the bundled one: it differs from the
/// bundled package and was never edited, i.e. it still is the package the panel installed.
fn should_update(installed_sig: &str, recorded: Option<&str>, bundled_sig: &str) -> bool {
    installed_sig != bundled_sig && recorded == Some(installed_sig)
}

/// At every start: an installed built-in plugin that was never edited is replaced
/// by the built-in version this panel ships. An edited one is left alone; its page offers the
/// update. Edits change the package signature, so "unedited" means the signature still equals
/// the one recorded when the panel installed it (`builtin_sig`).
pub fn update_unedited_builtins(data_dir: &Path, cfg: &mut AppConfig, log: &mut Vec<(&'static str, String)>) {
    update_installed(data_dir, cfg, log, builtins());
}

fn update_installed(data_dir: &Path, cfg: &mut AppConfig, log: &mut Vec<(&'static str, String)>, bundled: &[Builtin]) {
    use std::panic::{catch_unwind, AssertUnwindSafe};
    let mut recorded_any = false;
    for b in bundled {
        let dir = plugins_root(data_dir).join(&b.id);
        if !dir.is_dir() {
            continue; // not installed (deleted): installing it gets the new version
        }
        let sig = package_signature(&dir);
        let recorded = cfg.plugins.get(&b.id).and_then(|p| p.builtin_sig.clone());
        if sig == b.sig {
            // the same as the bundled one: unedited, so later versions may replace it
            if recorded.as_deref() != Some(sig.as_str()) {
                record_builtin_sig(cfg, &b.id, &sig);
                recorded_any = true;
            }
            continue;
        }
        if !should_update(&sig, recorded.as_deref(), &b.sig) {
            log.push((
                "info",
                format!("插件「{}」改过，没有自动更新到内置版本 {}：要用新的页面，请在「插件」页更新（会覆盖改动，先「导出」可以留一份）", b.name, b.version),
            ));
            continue;
        }
        match catch_unwind(AssertUnwindSafe(|| replace_with_builtin(data_dir, b))) {
            Ok(Ok(())) => {
                record_builtin_sig(cfg, &b.id, &b.sig);
                recorded_any = true;
                log.push(("info", format!("内置插件「{}」已更新到 {}", b.name, b.version)));
            }
            Ok(Err(e)) => log.push(("error", format!("内置插件「{}」更新到 {} 失败（下次启动再试）：{e}", b.name, b.version))),
            Err(_) => log.push(("error", format!("内置插件「{}」更新到 {} 时出错（下次启动再试）", b.name, b.version))),
        }
    }
    if recorded_any {
        persist_config(data_dir, cfg, log);
    }
}

/// The user installed it on purpose: a built-in plugin of this id is no longer dismissed.
pub(super) fn undismiss(app: &AppState, id: &str) {
    if app.plugins_dismissed().iter().any(|d| d == id) {
        let _ = app.update_config(|c| {
            c.plugins_dismissed.retain(|d| d != id);
            Ok(())
        });
    }
}

/// Install (or update to) the built-in version of a plugin; it is no longer dismissed.
pub fn install_builtin(app: &AppState, id: &str) -> Result<String, String> {
    let b = builtins().iter().find(|b| b.id == id).ok_or("没有这个内置插件")?;
    replace_with_builtin(&app.data_dir, b)?;
    let sig = b.sig.clone();
    app.update_config(|c| {
        record_builtin_sig(c, id, &sig);
        Ok(())
    })?;
    undismiss(app, id);
    reload(app, id);
    Ok(b.version.clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use crate::plugins::MANIFEST;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("cg-builtin-{}", crate::auth::random_token(16)));
            fs::create_dir(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_page_edit_preserves_machine_signatures_but_prevents_a_builtin_update() {
        let root = TempDir::new();
        let data = &root.0;
        let bundled = data.join("bundle");
        fs::create_dir(&bundled).unwrap();
        let yaml = include_str!("../../plugins/llama-chat/plugin.yaml");
        fs::write(bundled.join(MANIFEST), yaml).unwrap();
        fs::write(bundled.join("build.js"), "original").unwrap();
        let id = "llama-chat";
        let old = load_dir(&bundled, id);
        assert!(old.valid().is_some(), "{:?}", old.problems);
        let mut b = Builtin { id: id.into(), name: old.name(), version: old.version(), dir: bundled, sig: old.sig.clone() };
        let mut cfg = AppConfig::default();
        replace_with_builtin(data, &b).unwrap();
        record_builtin_sig(&mut cfg, id, &old.sig);
        let installed = plugins_root(data).join(id);
        fs::write(installed.join("build.js"), "user edit").unwrap();
        let edited = load_dir(&installed, id);
        assert!(edited.valid().is_some(), "{:?}", edited.problems);
        assert_ne!(edited.sig, old.sig);
        assert_eq!(edited.machine_sig, old.machine_sig);
        assert_eq!(edited.machine_sig_before, old.machine_sig_before);

        // Ship a new package. Only an exact match with the recorded one may be replaced.
        fs::write(b.dir.join("build.js"), "new version").unwrap();
        b.sig = package_signature(&b.dir);
        let mut log = Vec::new();
        update_installed(data, &mut cfg, &mut log, std::slice::from_ref(&b));
        assert_eq!(package_signature(&installed), edited.sig);
        assert_eq!(cfg.plugins[id].builtin_sig.as_ref(), Some(&old.sig));

        // The identical upgrade does go through if the user undoes the edit.
        fs::write(installed.join("build.js"), "original").unwrap();
        update_installed(data, &mut cfg, &mut log, std::slice::from_ref(&b));
        assert_eq!(package_signature(&installed), b.sig);
        assert_eq!(cfg.plugins[id].builtin_sig.as_ref(), Some(&b.sig));
    }

    #[test]
    fn only_an_unedited_builtin_is_updated() {
        assert!(should_update("a", Some("a"), "b"), "unedited: the recorded package");
        assert!(!should_update("edited", Some("a"), "b"), "edited is left alone");
        assert!(!should_update("a", None, "b"), "nothing recorded, nothing updated");
        assert!(!should_update("b", Some("b"), "b"), "already the bundled one");
    }
}
