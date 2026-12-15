//! Panel edits to installed files, with the same limits and checks as installation.

use std::path::Path;

use serde::Serialize;

use crate::{auth, page, state::AppState};
use super::{
    check_manifest, check_rel_path, get, packages::{plugin_files, MAX_FILES, MAX_TOTAL},
    problems_error, reload, validate::build_problem, Problem, MANIFEST,
};

/// Text files can be edited in the panel up to this size.
const MAX_TEXT: u64 = 2 << 20;

#[derive(Serialize)]
pub struct FileEntry {
    pub path: String,
    pub size: u64,
    /// Can be edited in the panel: UTF-8 text up to 2 MB.
    pub text: bool,
}

fn is_text(b: &[u8]) -> bool {
    !b.contains(&0) && std::str::from_utf8(b).is_ok()
}

pub fn list_files(app: &AppState, id: &str) -> Result<Vec<FileEntry>, String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    Ok(plugin_files(&inst.dir)
        .into_iter()
        .map(|(path, size)| {
            let text = size <= MAX_TEXT && std::fs::read(inst.dir.join(&path)).map(|b| is_text(&b)).unwrap_or(false);
            FileEntry { path, size, text }
        })
        .collect())
}

pub fn read_file(app: &AppState, id: &str, path: &str) -> Result<String, String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    check_rel_path(path)?;
    let p = inst.dir.join(path);
    let meta = std::fs::symlink_metadata(&p).map_err(|_| "文件不存在".to_string())?;
    if !meta.is_file() {
        return Err("文件不存在".into());
    }
    if meta.len() > MAX_TEXT {
        return Err(format!("文件太大，不能在面板里编辑（上限 {} MB）", MAX_TEXT >> 20));
    }
    let b = std::fs::read(&p).map_err(|e| e.to_string())?;
    if !is_text(&b) {
        return Err("不是文本文件，不能在面板里编辑".into());
    }
    String::from_utf8(b).map_err(|e| e.to_string())
}

pub enum SaveError {
    /// plugin.yaml did not pass the checks: it was not saved.
    Invalid { error: String, problems: Vec<Problem> },
    Other(String),
}

/// Save a text file of a plugin, creating folders as needed. `plugin.yaml` is checked first
/// and not saved when invalid.
pub fn write_file(app: &AppState, id: &str, path: &str, body: &[u8]) -> Result<(), SaveError> {
    let inst = get(app, id).ok_or_else(|| SaveError::Other("插件没有安装".into()))?;
    check_rel_path(path).map_err(SaveError::Other)?;
    if body.len() as u64 > MAX_TEXT {
        return Err(SaveError::Other(format!("文件太大（上限 {} MB）", MAX_TEXT >> 20)));
    }
    let text = std::str::from_utf8(body).map_err(|_| SaveError::Other("只能保存 UTF-8 文本".into()))?;
    if text.contains('\0') {
        return Err(SaveError::Other("文本里不能有 NUL 字符".into()));
    }
    let files = plugin_files(&inst.dir);
    if path == MANIFEST {
        let (m, mut problems) = check_manifest(text, Some(id));
        if problems.is_empty() {
            // the page's build file must be there already
            if let Some(build) = m.as_ref().and_then(|m| m.spec.as_ref()).and_then(page::build_file) {
                problems.extend(build_problem(text, build, &files));
            }
        }
        if !problems.is_empty() {
            return Err(SaveError::Invalid { error: problems_error(&problems), problems });
        }
    } else if body.len() as u64 > page::MAX_BUILD
        && inst.manifest.as_ref().and_then(|m| m.spec.as_ref()).and_then(page::build_file) == Some(path)
    {
        return Err(SaveError::Other(format!("「{path}」是页面的 build 文件，最多 {} KB", page::MAX_BUILD / 1024)));
    }
    let existing = files.iter().find(|f| f.0 == path).map(|f| f.1);
    if existing.is_none() && files.len() >= MAX_FILES {
        return Err(SaveError::Other(format!("文件太多（上限 {MAX_FILES} 个）")));
    }
    let total = files.iter().map(|f| f.1).sum::<u64>() - existing.unwrap_or(0) + body.len() as u64;
    if total > MAX_TOTAL {
        return Err(SaveError::Other(format!("插件文件合计太大（上限 {} MB）", MAX_TOTAL >> 20)));
    }
    let target = inst.dir.join(path);
    if target.is_dir() {
        return Err(SaveError::Other("这个路径是一个文件夹".into()));
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| SaveError::Other(format!("建文件夹失败：{e}")))?;
    }
    let tmp = target.with_file_name(format!(".{}.saving", auth::random_token(8)));
    std::fs::write(&tmp, body).map_err(|e| SaveError::Other(format!("保存失败：{e}")))?;
    if let Err(e) = std::fs::rename(&tmp, &target) {
        let _ = std::fs::remove_file(&tmp);
        return Err(SaveError::Other(format!("保存失败：{e}")));
    }
    reload(app, id);
    Ok(())
}

pub fn delete_file(app: &AppState, id: &str, path: &str) -> Result<(), String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    check_rel_path(path)?;
    if path == MANIFEST {
        return Err("plugin.yaml 不能删除".into());
    }
    let target = inst.dir.join(path);
    if !std::fs::symlink_metadata(&target).map(|m| m.is_file()).unwrap_or(false) {
        return Err("文件不存在".into());
    }
    std::fs::remove_file(&target).map_err(|e| format!("删除失败：{e}"))?;
    // folders left empty go too
    let mut dir = target.parent().map(Path::to_path_buf);
    while let Some(d) = dir {
        if d == inst.dir || std::fs::remove_dir(&d).is_err() {
            break;
        }
        dir = d.parent().map(Path::to_path_buf);
    }
    reload(app, id);
    Ok(())
}
