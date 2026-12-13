//! Data moves at startup, before anything else uses the data. Each step is logged; a step that
//! fails leaves its source in place, and nothing here stops the panel.
//!
//! - Stage 1 (docs/plugin-framework.md §12): from the hard-wired ComfyUI to plugins, once.
//! - Every start (docs/page-generator.md §7.5, decision D9): a built-in plugin that was never
//!   edited is updated to the built-in version this panel ships.

use std::{
    panic::{catch_unwind, AssertUnwindSafe},
    path::Path,
};

use serde_json::Value;

use crate::config::{AppConfig, LEGACY_PLUGIN};

const MARKER: &str = ".plugins-v1-migrated";

/// Package signatures (`plugins::package_signature`) of the built-in plugins as shipped in earlier
/// versions. An installed copy with one of them was never edited, so the new built-in version may
/// replace it. moss-image: the first signature is plugins/moss-image of version 1.0.0 (stage 1,
/// commit 25b3dcc, computed from the git blobs with the same algorithm); the second is version
/// 1.1.0 (commit e5b8a6e).
const STAGE1_BUILTINS: [(&str, &[&str]); 1] = [(
    LEGACY_PLUGIN,
    &[
        "2e51160ca0ef9630402a504c4acf0aab4608ffa42a49086d40a152cfabb28d53",
        "f357d3a0d1dbf823c7bb30ef19718456899951c026753a69c5cdf96adf391693",
    ],
)];

type Log = Vec<(&'static str, String)>;
type Step = Result<(&'static str, String), String>;

fn info(msg: impl Into<String>) -> Step {
    Ok(("info", msg.into()))
}

fn step(log: &mut Log, what: &str, f: impl FnOnce() -> Step) {
    match catch_unwind(AssertUnwindSafe(f)) {
        Ok(Ok((level, done))) => log.push((level, format!("迁移到插件：{what}：{done}"))),
        Ok(Err(e)) => log.push(("error", format!("迁移到插件：{what}失败：{e}（原来的文件留在原处）"))),
        Err(_) => log.push(("error", format!("迁移到插件：{what}时出错（原来的文件留在原处）"))),
    }
}

/// Every move that has not been done yet, in order.
pub fn run(data_dir: &Path, cfg: &mut AppConfig, log: &mut Log) {
    to_plugins(data_dir, cfg, log);
    update_unedited_builtins(data_dir, cfg, log);
}

/// Whether an installed built-in plugin is replaced by the bundled one: it differs from the
/// bundled package and was never edited, i.e. it still is the package the panel installed
/// (`recorded`) or one of the stage-1 packages.
fn should_update(installed_sig: &str, recorded: Option<&str>, stage1: &[&str], bundled_sig: &str) -> bool {
    installed_sig != bundled_sig && (recorded == Some(installed_sig) || stage1.contains(&installed_sig))
}

/// At every start (decision D9): an installed built-in plugin that was never edited is replaced
/// by the built-in version this panel ships. An edited one is left alone; its page offers the
/// update. Edits change the package signature, so "unedited" is: the signature still equals
/// the one recorded when the panel installed it (`builtin_sig`), or a stage-1 signature.
fn update_unedited_builtins(data_dir: &Path, cfg: &mut AppConfig, log: &mut Log) {
    let mut recorded_any = false;
    for b in crate::plugins::builtins() {
        let dir = crate::plugins::plugins_root(data_dir).join(&b.id);
        if !dir.is_dir() {
            continue; // not installed (deleted): installing it gets the new version
        }
        let sig = crate::plugins::package_signature(&dir);
        let recorded = cfg.plugins.get(&b.id).and_then(|p| p.builtin_sig.clone());
        if sig == b.sig {
            // the same as the bundled one: unedited, so later versions may replace it
            if recorded.as_deref() != Some(sig.as_str()) {
                crate::plugins::record_builtin_sig(cfg, &b.id, &sig);
                recorded_any = true;
            }
            continue;
        }
        let stage1: &[&str] = STAGE1_BUILTINS.iter().find(|(id, _)| *id == b.id).map(|(_, s)| *s).unwrap_or(&[]);
        if !should_update(&sig, recorded.as_deref(), stage1, &b.sig) {
            log.push((
                "info",
                format!("插件「{}」改过，没有自动更新到内置版本 {}：要用新的页面，请在「插件」页更新（会覆盖改动，先「导出」可以留一份）", b.name, b.version),
            ));
            continue;
        }
        match catch_unwind(AssertUnwindSafe(|| crate::plugins::replace_with_builtin(data_dir, b))) {
            Ok(Ok(())) => {
                crate::plugins::record_builtin_sig(cfg, &b.id, &b.sig);
                recorded_any = true;
                log.push(("info", format!("内置插件「{}」已更新到 {}", b.name, b.version)));
            }
            Ok(Err(e)) => log.push(("error", format!("内置插件「{}」更新到 {} 失败（下次启动再试）：{e}", b.name, b.version))),
            Err(_) => log.push(("error", format!("内置插件「{}」更新到 {} 时出错（下次启动再试）", b.name, b.version))),
        }
    }
    if recorded_any {
        crate::plugins::persist_config(data_dir, cfg, log);
    }
}

/// Stage 1, once. `cfg` was loaded with the old names already taken over (config::load);
/// saving it writes only the new ones.
fn to_plugins(data_dir: &Path, cfg: &mut AppConfig, log: &mut Log) {
    let marker = data_dir.join(MARKER);
    if marker.exists() {
        return;
    }
    log.push(("info", "开始把 ComfyUI 的数据迁移到插件（只做一次）".to_string()));
    let old = data_dir.join("comfy").join(crate::config::DEFAULT_ACCOUNT_ID);
    let plugin_data = data_dir.join("plugin-data").join(LEGACY_PLUGIN);

    step(log, "备份 config.json", || backup_config(data_dir));
    let mut installed = Log::new();
    step(log, "安装内置插件", || {
        crate::plugins::install_builtins(data_dir, cfg, &mut installed);
        info(if installed.is_empty() { "没有要安装的".to_string() } else { format!("{} 条记录，见下", installed.len()) })
    });
    log.append(&mut installed);
    step(log, "生成的文件 → 素材库", || {
        move_tree(&old.join("output"), &crate::library::generated_dir(data_dir, LEGACY_PLUGIN))
    });
    step(log, "上传的文件 → 素材库", || move_tree(&old.join("input"), &crate::library::uploads_dir(data_dir)));
    step(log, "工作流和设置 → 插件数据", || move_tree(&old.join("user"), &plugin_data.join("user")));
    step(log, "自定义节点列表 → 插件数据", || {
        move_file(&old.join("custom_nodes.json"), &plugin_data.join("state").join("custom_nodes.json"))
    });
    step(log, "删除旧的缩略图", || remove_tree(&old.join("thumbs")));
    step(log, "ComfyUI 前端镜像 → 插件静态文件镜像", || {
        move_static(&data_dir.join("comfy-static"), &data_dir.join("plugin-static").join(LEGACY_PLUGIN))
    });
    step(log, "config.json 改用新的名字", || rename_config(data_dir, cfg));
    let mut sessions = Vec::new();
    step(log, "runtime.json 去掉旧的 ComfyUI 部署", || drop_old_runtime(data_dir, &mut sessions));
    for s in sessions {
        log.push(("warn", format!("{s} 上用旧版本部署的 ComfyUI 需要在「插件」页重新部署")));
    }
    step(log, "清理 comfy/", || cleanup(&data_dir.join("comfy")));
    match std::fs::write(&marker, crate::state::now_ms().to_string()) {
        Ok(()) => log.push(("info", "迁移到插件完成".to_string())),
        Err(e) => log.push(("error", format!("写入迁移标记失败（下次启动会再迁移一次）：{e}"))),
    }
}

fn backup_config(data_dir: &Path) -> Step {
    let src = data_dir.join("config.json");
    let dst = data_dir.join("config.json.before-plugins");
    if !src.exists() {
        return info("没有 config.json，不用备份");
    }
    if dst.exists() {
        return info("备份已经存在");
    }
    std::fs::copy(&src, &dst).map_err(|e| e.to_string())?;
    crate::state::restrict_permissions(&dst);
    info("已备份到 config.json.before-plugins")
}

/// `comfy.extra_models` and `comfy_tokens` were taken over when the config was loaded; saving
/// writes them under their new names. A file that could not be read is left alone: the loaded
/// config is then the default one.
fn rename_config(data_dir: &Path, cfg: &AppConfig) -> Step {
    let Ok(text) = std::fs::read_to_string(data_dir.join("config.json")) else { return info("没有 config.json") };
    let v: Value = serde_json::from_str(&text).map_err(|e| format!("config.json 解析失败，没有改写：{e}"))?;
    if v.get("comfy").is_none() && v.get("comfy_tokens").is_none() {
        return info("没有要改名的设置");
    }
    if v.get("accounts").is_some() && serde_json::from_value::<AppConfig>(v).is_err() {
        return Err("config.json 的内容读不出来，没有改写".into());
    }
    crate::config::save(data_dir, cfg).map_err(|e| e.to_string())?;
    info("额外模型归到 MOSS 生图插件的 extra_models 设置里，下载令牌改名为 tokens")
}

#[derive(Default)]
struct Counts {
    moved: usize,
    kept: usize,
    failed: usize,
}

/// Move a folder's contents into another, merging into folders that exist. A file the target
/// has already (but the same one) stays where it is.
fn move_tree(src: &Path, dst: &Path) -> Step {
    if !src.exists() {
        return info("没有要迁移的文件");
    }
    if !dst.exists() {
        if let Some(parent) = dst.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        if std::fs::rename(src, dst).is_ok() {
            return info(format!("已整体移到 {}", dst.display()));
        }
    }
    let mut n = Counts::default();
    merge(src, dst, &mut n);
    remove_empty_dirs(src);
    if n.failed > 0 {
        return Err(format!("移动了 {} 个文件，{} 个移动失败", n.moved, n.failed));
    }
    if n.kept > 0 {
        return Ok(("warn", format!("移动了 {} 个文件；{} 个与新位置的文件冲突，留在 {}", n.moved, n.kept, src.display())));
    }
    info(format!("移动了 {} 个文件", n.moved))
}

fn merge(src: &Path, dst: &Path, n: &mut Counts) {
    if std::fs::create_dir_all(dst).is_err() {
        n.failed += 1;
        return;
    }
    let Ok(entries) = std::fs::read_dir(src) else {
        n.failed += 1;
        return;
    };
    for e in entries.flatten() {
        let Ok(kind) = e.file_type() else {
            n.failed += 1;
            continue;
        };
        let (from, to) = (e.path(), dst.join(e.file_name()));
        if kind.is_dir() {
            merge(&from, &to, n);
        } else if !kind.is_file() {
            n.kept += 1; // links stay
        } else if !to.exists() {
            match std::fs::rename(&from, &to) {
                Ok(()) => n.moved += 1,
                Err(_) => n.failed += 1,
            }
        } else if crate::library::same_file(&from, &to) {
            let _ = std::fs::remove_file(&from);
            n.moved += 1;
        } else {
            n.kept += 1;
        }
    }
}

fn move_file(src: &Path, dst: &Path) -> Step {
    if !src.is_file() {
        return info("没有要迁移的文件");
    }
    if dst.exists() {
        return Ok(("warn", format!("{} 已经存在，旧文件留在 {}", dst.display(), src.display())));
    }
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::rename(src, dst).map_err(|e| e.to_string())?;
    info(format!("已移到 {}", dst.display()))
}

fn remove_tree(dir: &Path) -> Step {
    if !dir.exists() {
        return info("没有旧的缩略图");
    }
    std::fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    info("已删除，缩略图会按需重新生成")
}

/// The mirrors of ComfyUI's frontend; unfinished uploads of the old layout are dropped.
fn move_static(src: &Path, dst: &Path) -> Step {
    if !src.exists() {
        return info("没有前端镜像");
    }
    if let Ok(entries) = std::fs::read_dir(src) {
        for e in entries.flatten() {
            if e.file_name().to_string_lossy().starts_with('.') {
                let p = e.path();
                let _ = if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
            }
        }
    }
    move_tree(src, dst)
}

/// The ComfyUI deployments of the old layout (`comfys`, `comfy`) leave runtime.json; the
/// sessions they were on are returned.
fn drop_old_runtime(data_dir: &Path, sessions: &mut Vec<String>) -> Step {
    let path = data_dir.join("runtime.json");
    let Ok(text) = std::fs::read_to_string(&path) else { return info("没有 runtime.json") };
    let mut v: Value = serde_json::from_str(&text).map_err(|e| format!("runtime.json 解析失败：{e}"))?;
    let mut changed = false;
    // one entry per account, or (older) one entry for the only account
    if v.get("held").is_some() || v.get("resume").is_some() {
        drop_comfy(&mut v, sessions, &mut changed);
    } else if let Some(map) = v.as_object_mut() {
        for entry in map.values_mut() {
            drop_comfy(entry, sessions, &mut changed);
        }
    }
    if !changed {
        return info("没有旧的部署");
    }
    let tmp = data_dir.join("runtime.json.tmp");
    std::fs::write(&tmp, v.to_string()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    info(format!("去掉了 {} 个旧的部署", sessions.len()))
}

fn drop_comfy(entry: &mut Value, sessions: &mut Vec<String>, changed: &mut bool) {
    let Some(o) = entry.as_object_mut() else { return };
    let session_of = |c: &Value| c.get("session").and_then(Value::as_str).map(str::to_string);
    if let Some(list) = o.remove("comfys") {
        sessions.extend(list.as_array().into_iter().flatten().filter_map(session_of));
        *changed = true;
    }
    if let Some(c) = o.remove("comfy") {
        sessions.extend(session_of(&c));
        *changed = true;
    }
}

/// Remove empty folders below `dir` (and `dir` itself when it ends up empty); true when it went.
fn remove_empty_dirs(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else { return false };
    let mut empty = true;
    for e in entries.flatten() {
        let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if !(is_dir && remove_empty_dirs(&e.path())) {
            empty = false;
        }
    }
    empty && std::fs::remove_dir(dir).is_ok()
}

/// What is left of the old layout: empty folders go, anything else is listed and kept.
fn cleanup(comfy: &Path) -> Step {
    if !comfy.exists() {
        return info("没有剩下的文件");
    }
    remove_empty_dirs(comfy);
    if !comfy.exists() {
        return info("已删除空的 comfy 文件夹");
    }
    let left = crate::library::list_files(comfy);
    let sample: Vec<&str> = left.iter().take(5).map(|f| f.path.as_str()).collect();
    Ok((
        "warn",
        format!("{} 里还剩 {} 个文件没有迁移，保留不动：{}", comfy.display(), left.len(), sample.join("、")),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const S1: &[&str] = &["old1"];

    #[test]
    fn unedited_by_record() {
        assert!(should_update("a", Some("a"), &[], "b"));
    }

    #[test]
    fn unedited_by_stage1_list() {
        assert!(should_update("old1", None, S1, "b"));
        assert!(should_update("old1", Some("zzz"), S1, "b"));
    }

    #[test]
    fn edited_is_left_alone() {
        assert!(!should_update("edited", Some("a"), S1, "b"));
        assert!(!should_update("edited", None, S1, "b"));
    }

    #[test]
    fn no_record_no_update() {
        assert!(!should_update("a", None, &[], "b"));
    }

    #[test]
    fn same_signature_needs_nothing() {
        assert!(!should_update("b", Some("b"), S1, "b"));
        assert!(!should_update("old1", None, S1, "old1"));
    }

    #[test]
    fn recorded_signatures_are_package_signatures() {
        for (id, sigs) in STAGE1_BUILTINS {
            assert!(crate::plugins::valid_id(id), "{id}");
            for s in sigs {
                assert!(s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)), "{s}");
            }
        }
    }
}
